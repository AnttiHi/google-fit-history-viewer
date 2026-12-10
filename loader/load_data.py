"""Load locations from every supported file directly inside the data folder.

The database records the hash of every file it has loaded, so each run only
loads files with new content. Points already in the database are not inserted
again, so files can be added, renamed or overlap each other (for example
successive Takeout exports).

Supported files are .tcx, .gpx, .fit, .kml and .json, each optionally gzipped
(such as .fit.gz), and .zip files containing any of those.

Each point is stored with its source. Activity recordings are "activity", and the
lower accuracy phone location data in .json files is "location_history".
"""
import datetime
import gzip
import hashlib
import io
import itertools
import json
import os
import sys
import xml.etree.ElementTree as ET
import zipfile
import zlib
from collections import Counter
from pathlib import Path

import fitdecode
import psycopg2
from dotenv import load_dotenv
from psycopg2.extras import execute_values

BATCH_SIZE = 10000
SOURCE_ACTIVITY = "activity"
SOURCE_LOCATION_HISTORY = "location_history"
TCX_NAMESPACE = {"": "http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"}
# Errors raised by a file that is corrupt or not shaped as its format promises.
MALFORMED_ERRORS = (
    ET.ParseError,
    ValueError,
    TypeError,
    KeyError,
    AttributeError,
    IndexError,
    EOFError,
    gzip.BadGzipFile,
    zlib.error,
    fitdecode.FitError,
)
# Degrees per FIT "semicircle", the unit FIT files store positions in.
FIT_SEMICIRCLE = 180 / 2**31


def clean_tag(tag):
    return tag.split("}")[1] if "}" in tag else tag


def child_text(element, name):
    """Return the text of a direct child, ignoring its XML namespace."""
    for child in element:
        if clean_tag(child.tag) == name:
            return child.text
    return None


def parse_xml(raw):
    # Some exporters, Strava among them, put whitespace before the XML declaration.
    return ET.fromstring(raw.lstrip())


def activity_type_from_name(name):
    """Map a free-form sport name to the type names the map colors points by."""
    lowered = str(name or "").strip().lower()
    if "run" in lowered:
        return "Running"
    if "walk" in lowered:
        return "Walking"
    if "bik" in lowered or "cycl" in lowered or "ride" in lowered:
        return "Biking"
    if not lowered or lowered == "generic" or lowered.isdigit():
        return "Other"
    return lowered.replace("_", " ").capitalize()


def to_naive_utc(timestamp):
    """Convert a datetime to naive UTC, as stored in the database."""
    if timestamp.tzinfo is not None:
        timestamp = timestamp.astimezone(datetime.timezone.utc).replace(tzinfo=None)
    return timestamp


def parse_timestamp(text):
    return to_naive_utc(datetime.datetime.fromisoformat(text.strip()))


def from_epoch(seconds):
    utc = datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc)
    return utc.replace(tzinfo=None)


# Every parser yields (lat, lng, timestamp, type, activity_id).
def parse_tcx(data):
    root = parse_xml(data)
    prev_timestamp = None
    for activity in root.findall(".//Activity", TCX_NAMESPACE):
        activity_type = activity.attrib.get("Sport", "Unknown")
        activity_id = activity.findtext("Id", None, TCX_NAMESPACE)
        lat = lng = timestamp = None

        for trackpoint in activity.findall(".//Trackpoint", TCX_NAMESPACE):
            for child in trackpoint:
                clean_child_tag = clean_tag(child.tag)
                if clean_child_tag == "Position":
                    latitude = trackpoint.find(".//LatitudeDegrees", TCX_NAMESPACE)
                    longitude = trackpoint.find(".//LongitudeDegrees", TCX_NAMESPACE)
                    if latitude is not None and longitude is not None:
                        lat, lng = latitude.text, longitude.text
                elif clean_child_tag == "Time":
                    timestamp = child.text
                if lat is not None and lng is not None and timestamp != prev_timestamp:
                    yield (
                        float(lat),
                        float(lng),
                        parse_timestamp(timestamp),
                        activity_type,
                        activity_id,
                    )
                    prev_timestamp = timestamp


def parse_gpx(raw):
    root = parse_xml(raw)
    for track in root.iter():
        if clean_tag(track.tag) != "trk":
            continue
        activity_type = activity_type_from_name(child_text(track, "type"))
        activity_id = None
        for point in track.iter():
            if clean_tag(point.tag) != "trkpt":
                continue
            time = child_text(point, "time")
            if not time:
                continue
            timestamp = parse_timestamp(time)
            activity_id = activity_id or timestamp.isoformat()
            yield (
                float(point.attrib["lat"]),
                float(point.attrib["lon"]),
                timestamp,
                activity_type,
                activity_id,
            )


def parse_fit(raw):
    records = []
    sport = None
    with fitdecode.FitReader(io.BytesIO(raw)) as reader:
        for frame in reader:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            # The sport is often written after the records it describes.
            if frame.name in ("sport", "session") and sport is None:
                sport = frame.get_value("sport", fallback=None)
            elif frame.name == "record":
                lat = frame.get_value("position_lat", fallback=None)
                lng = frame.get_value("position_long", fallback=None)
                timestamp = frame.get_value("timestamp", fallback=None)
                if lat is not None and lng is not None and timestamp is not None:
                    records.append((lat, lng, to_naive_utc(timestamp)))

    activity_type = activity_type_from_name(sport)
    activity_id = records[0][2].isoformat() if records else None
    for lat, lng, timestamp in records:
        yield (
            lat * FIT_SEMICIRCLE,
            lng * FIT_SEMICIRCLE,
            timestamp,
            activity_type,
            activity_id,
        )


def parse_kml(raw):
    """KML points with a time: gx:Track elements and timestamped Placemark points.

    Plain LineStrings are not read, as they have no time for each point.
    """
    root = parse_xml(raw)
    for element in root.iter():
        tag = clean_tag(element.tag)
        if tag == "Track":
            whens = [c.text for c in element if clean_tag(c.tag) == "when"]
            coords = [c.text for c in element if clean_tag(c.tag) == "coord"]
            for when, coord in zip(whens, coords):
                if when and coord:
                    lng, lat = coord.split()[:2]
                    yield float(lat), float(lng), parse_timestamp(when), "Other", None
        elif tag == "Placemark":
            when = coordinates = None
            for child in element:
                if clean_tag(child.tag) == "TimeStamp":
                    when = child_text(child, "when")
                elif clean_tag(child.tag) == "Point":
                    coordinates = child_text(child, "coordinates")
            if when and coordinates:
                lng, lat = coordinates.strip().split(",")[:2]
                yield float(lat), float(lng), parse_timestamp(when), "Other", None


def parse_records_json(data):
    """Location History export: Records.json."""
    for record in data["locations"]:
        if "latitudeE7" not in record or "longitudeE7" not in record:
            continue
        if "timestamp" in record:
            timestamp = parse_timestamp(record["timestamp"])
        else:
            timestamp = from_epoch(int(record["timestampMs"]) / 1000)
        yield (
            record["latitudeE7"] / 1e7,
            record["longitudeE7"] / 1e7,
            timestamp,
            "Other",
            None,
        )


def parse_lat_lng(text):
    lat, lng = text.replace("°", "").split(",")
    return float(lat), float(lng)


def parse_timeline_json(data):
    """Timeline export from a phone: Timeline.json."""
    for segment in data.get("semanticSegments", []):
        for point in segment.get("timelinePath", []):
            lat, lng = parse_lat_lng(point["point"])
            yield lat, lng, parse_timestamp(point["time"]), "Other", None
    for signal in data.get("rawSignals", []):
        position = signal.get("position")
        if position:
            lat, lng = parse_lat_lng(position["LatLng"])
            yield lat, lng, parse_timestamp(position["timestamp"]), "Other", None


def parse_fit_json(data):
    """Google Fit "All Data" export: location sample files."""
    for point in data["Data Points"]:
        if point.get("dataTypeName") != "com.google.location.sample":
            continue
        values = point["fitValue"]
        yield (
            values[0]["value"]["fpVal"],
            values[1]["value"]["fpVal"],
            from_epoch(int(point["startTimeNanos"]) / 1e9),
            "Other",
            None,
        )


def parse_json(raw):
    """Return the points of a JSON file, or None if it holds no known location format."""
    data = json.loads(raw)
    if isinstance(data, dict):
        if "locations" in data:
            return parse_records_json(data)
        if "semanticSegments" in data or "rawSignals" in data:
            return parse_timeline_json(data)
        if "Data Points" in data:
            return parse_fit_json(data)
    return None


# File suffix -> (parser, source of its points). The source follows from the format
# alone, so renaming a phone export cannot make it pass for an activity.
PARSERS = {
    ".tcx": (parse_tcx, SOURCE_ACTIVITY),
    ".gpx": (parse_gpx, SOURCE_ACTIVITY),
    ".fit": (parse_fit, SOURCE_ACTIVITY),
    ".kml": (parse_kml, SOURCE_ACTIVITY),
    ".json": (parse_json, SOURCE_LOCATION_HISTORY),
}


def is_activity_file(name):
    return name.lower().removesuffix(".gz").endswith(tuple(PARSERS))


def parse_activity_file(name, raw):
    """Return the points of a file with their source, or None if it holds no known format."""
    name = name.lower()
    if name.endswith(".gz"):
        raw = gzip.decompress(raw)
        name = name.removesuffix(".gz")
    parser, source = PARSERS[Path(name).suffix]
    points = parser(raw)
    if points is None:
        return None
    return (point + (source,) for point in points)


def read_zip(path, stats):
    with zipfile.ZipFile(path) as archive:
        for entry in archive.infolist():
            if not is_activity_file(entry.filename):
                continue
            try:
                points = parse_activity_file(entry.filename, archive.read(entry))
                if points is None:
                    stats["ignored"] += 1
                    continue
                yield from points
            except MALFORMED_ERRORS as e:
                print(f"  WARNING: skipping {entry.filename}: {e}")
                stats["malformed"] += 1


def read_points(path, stats):
    if path.suffix.lower() == ".zip":
        return read_zip(path, stats)
    points = parse_activity_file(path.name, path.read_bytes())
    if points is None:
        raise ValueError("no known location format found")
    return points


def find_data_files(data_dir):
    return sorted(
        path
        for path in data_dir.iterdir()
        if path.is_file()
        and (path.suffix.lower() == ".zip" or is_activity_file(path.name))
    )


def hash_file(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "blake2b").hexdigest()


def load_points(conn, points):
    """Insert the points that are not in the database yet, returning how many were new."""
    with conn.cursor() as cur:
        points = iter(points)
        while batch := list(itertools.islice(points, BATCH_SIZE)):
            execute_values(cur, "INSERT INTO incoming VALUES %s", batch)
        cur.execute("ANALYZE incoming")
        # The geometry holds (lat, lng) as (x, y); the web client relies on this order.
        cur.execute(
            """
            INSERT INTO locations (geom, timestamp, type, activity_id, source)
            SELECT
                ST_SetSRID(ST_MakePoint(i.lat, i.lng), 4326),
                i.ts, i.type, i.activity_id, i.source
            FROM (
                SELECT DISTINCT ON (source, ts, lat, lng) * FROM incoming
                ORDER BY source, ts, lat, lng
            ) i
            WHERE NOT EXISTS (
                SELECT 1 FROM locations l
                WHERE l.source = i.source
                    AND l.timestamp = i.ts
                    AND ST_X(l.geom) = i.lat
                    AND ST_Y(l.geom) = i.lng
            )
            """
        )
        return cur.rowcount


def prepare_database(conn):
    with conn.cursor() as cur:
        # Databases created before the source column hold only activity data.
        cur.execute(
            """
            ALTER TABLE locations
            ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'activity'
            """
        )
        cur.execute("DROP INDEX IF EXISTS locations_timestamp_idx")
        cur.execute(
            """
            CREATE INDEX IF NOT EXISTS locations_source_timestamp_idx
            ON locations (source, timestamp)
            """
        )
        cur.execute(
            """
            CREATE TEMP TABLE incoming (
                lat DOUBLE PRECISION,
                lng DOUBLE PRECISION,
                ts TIMESTAMP,
                type TEXT,
                activity_id TEXT,
                source TEXT
            ) ON COMMIT DELETE ROWS
            """
        )
        # Kept next to the locations so that wiping the database also forgets what was
        # loaded, and so that a file is recorded in the same transaction as its points.
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS loaded_files (
                hash TEXT PRIMARY KEY,
                name TEXT,
                loaded_at TIMESTAMP DEFAULT now()
            )
            """
        )
    conn.commit()


def get_loaded_hashes(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT hash FROM loaded_files")
        hashes = {row[0] for row in cur.fetchall()}
    conn.commit()
    return hashes


def record_loaded_file(conn, file_hash, name):
    with conn.cursor() as cur:
        cur.execute(
            "INSERT INTO loaded_files (hash, name) VALUES (%s, %s)", (file_hash, name)
        )


def main():
    load_dotenv()
    data_dir = Path(os.getenv("DATA_DIR", "/data"))

    print("Connecting to database...")
    conn = psycopg2.connect(
        database=os.getenv("DB_NAME"),
        user=os.getenv("DB_USER"),
        password=os.getenv("DB_PASSWORD"),
        host=os.getenv("DB_HOST", "db"),
        port=os.getenv("DB_PORT", "5432"),
    )
    prepare_database(conn)
    loaded_hashes = get_loaded_hashes(conn)

    failed = 0
    for path in find_data_files(data_dir):
        file_hash = hash_file(path)
        if file_hash in loaded_hashes:
            print(f"Already loaded, skipping: {path.name}")
            continue

        print(f"Loading {path.name}...")
        stats = Counter()
        try:
            added = load_points(conn, read_points(path, stats))
        except (zipfile.BadZipFile, *MALFORMED_ERRORS) as e:
            conn.rollback()
            print(f"  WARNING: could not load {path.name}: {e}")
            failed += 1
            continue
        record_loaded_file(conn, file_hash, path.name)
        conn.commit()
        loaded_hashes.add(file_hash)
        print(
            f"  {added} new locations"
            f" ({stats['malformed']} malformed files,"
            f" {stats['ignored']} JSON files without location data)"
        )

    with conn.cursor() as cur:
        cur.execute("SELECT COUNT(id) FROM locations")
        print(f"Total locations: {cur.fetchone()[0]}")
    conn.close()

    # A bad file must not keep the app from starting: it depends on this exiting cleanly.
    if failed:
        print(f"Done, but {failed} files could not be loaded", file=sys.stderr)
    else:
        print("Data uploaded!")


if __name__ == "__main__":
    main()

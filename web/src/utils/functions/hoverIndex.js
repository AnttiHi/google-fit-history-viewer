const CELL_SIZE = 0.002;
const NO_ACTIVITY = { points: [], segments: [] };

const cellOf = (degrees) => Math.floor(degrees / CELL_SIZE);
const cellKey = (column, row) => column * 1000000 + row;

function addToCell(cells, lng, lat, id) {
    const key = cellKey(cellOf(lng), cellOf(lat));
    const cell = cells.get(key);
    if (cell) cell.push(id);
    else cells.set(key, [id]);
}

function distanceToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
    return { distance: Math.hypot(px - ax - t * dx, py - ay - t * dy), t };
}

// Finds what is under the cursor from the data itself, so it does not depend on how
// large or how visible the points are drawn. Points have their position as [lat, lng],
// segments have sourcePosition and targetPosition as [lng, lat] and their end points
// as source and target. maxSegmentLength is in degrees.
export function createHoverIndex(points, segments, maxSegmentLength = 0) {
    const cells = new Map();
    const activities = new Map();

    const activityEntry = (id) => {
        let entry = activities.get(id);
        if (!entry) {
            entry = { points: [], segments: [] };
            activities.set(id, entry);
        }
        return entry;
    };

    points.forEach((point, i) => {
        const [lat, lng] = point.geojson.coordinates;
        addToCell(cells, lng, lat, i);
        if (point.activity_id) activityEntry(point.activity_id).points.push(point);
    });
    segments.forEach((segment, i) => {
        addToCell(cells, segment.sourcePosition[0], segment.sourcePosition[1], points.length + i);

        const id = segment.source.activity_id;
        if (id && id === segment.target.activity_id) activityEntry(id).segments.push(segment);
    });

    const candidateCells = (minLng, maxLng, minLat, maxLat) => {
        const columns = cellOf(maxLng) - cellOf(minLng) + 1;
        const rows = cellOf(maxLat) - cellOf(minLat) + 1;
        if (columns * rows >= cells.size) return Array.from(cells.values());

        const found = [];
        for (let column = cellOf(minLng); column <= cellOf(maxLng); column++) {
            for (let row = cellOf(minLat); row <= cellOf(maxLat); row++) {
                const cell = cells.get(cellKey(column, row));
                if (cell) found.push(cell);
            }
        }
        return found;
    };

    return {
        // The points and line segments of one activity.
        activity(id) {
            return activities.get(id) || NO_ACTIVITY;
        },

        // Returns the nearest point within radiusPixels of the position, or null. A hit
        // on a line returns the end of that line closest to the cursor.
        find(lng, lat, zoom, radiusPixels) {
            if (cells.size === 0) return null;

            // Deck.gl zoom levels are based on a 512 pixel world.
            const lngPerPixel = 360 / (512 * Math.pow(2, zoom));
            const latPerPixel = lngPerPixel * Math.cos((lat * Math.PI) / 180);
            const toX = (value) => (value - lng) / lngPerPixel;
            const toY = (value) => (value - lat) / latPerPixel;

            const reach = segments.length > 0 ? maxSegmentLength : 0;
            const lngReach = radiusPixels * lngPerPixel + reach;
            const latReach = radiusPixels * latPerPixel + reach;

            let best = null;
            let bestDistance = radiusPixels;
            // Anything this close looks the same on screen, and zoomed out it saves
            // searching through most of the data on every mouse move.
            const closeEnough = 1;

            for (const cell of candidateCells(lng - lngReach, lng + lngReach, lat - latReach, lat + latReach)) {
                for (const id of cell) {
                    if (id < points.length) {
                        const [pointLat, pointLng] = points[id].geojson.coordinates;
                        const distance = Math.hypot(toX(pointLng), toY(pointLat));
                        if (distance <= bestDistance) {
                            bestDistance = distance;
                            best = points[id];
                        }
                    } else {
                        const segment = segments[id - points.length];
                        const { distance, t } = distanceToSegment(
                            0,
                            0,
                            toX(segment.sourcePosition[0]),
                            toY(segment.sourcePosition[1]),
                            toX(segment.targetPosition[0]),
                            toY(segment.targetPosition[1])
                        );
                        if (distance <= bestDistance) {
                            bestDistance = distance;
                            best = t < 0.5 ? segment.source : segment.target;
                        }
                    }
                    if (bestDistance <= closeEnough) return best;
                }
            }

            return best;
        },
    };
}

import { createHoverIndex } from './hoverIndex';

const ZOOM = 16;
const RADIUS = 10;
const LNG_PER_PIXEL = 360 / (512 * Math.pow(2, ZOOM));
const LAT = 65;
const LNG = 25.5;
const LAT_PER_PIXEL = LNG_PER_PIXEL * Math.cos((LAT * Math.PI) / 180);

const pointAt = (name, pixelsEast = 0, pixelsNorth = 0) => ({
    name,
    geojson: { coordinates: [LAT + pixelsNorth * LAT_PER_PIXEL, LNG + pixelsEast * LNG_PER_PIXEL] },
});

const segmentBetween = (source, target) => ({
    source,
    target,
    sourcePosition: [source.geojson.coordinates[1], source.geojson.coordinates[0]],
    targetPosition: [target.geojson.coordinates[1], target.geojson.coordinates[0]],
});

const find = (points, segments = [], maxLength = 0.0005) =>
    createHoverIndex(points, segments, maxLength).find(LNG, LAT, ZOOM, RADIUS);

test('finds a point inside the radius', () => {
    const point = pointAt('near', 8);

    expect(find([point])).toBe(point);
});

test('ignores a point outside the radius', () => {
    expect(find([pointAt('far', 12)])).toBeNull();
});

test('picks the nearest of several points', () => {
    const near = pointAt('near', 3);

    expect(find([pointAt('further', -7), near, pointAt('furthest', 0, 9)])).toBe(near);
});

test('finds a point across a grid cell boundary', () => {
    const index = createHoverIndex([{ name: 'edge', geojson: { coordinates: [0.0020001, 0.0020001] } }], []);

    expect(index.find(0.0019999, 0.0019999, ZOOM, RADIUS).name).toBe('edge');
});

test('finds a line in the middle, far from both of its ends', () => {
    const west = pointAt('west', -100, 4);
    const east = pointAt('east', 60, 4);

    expect(find([], [segmentBetween(west, east)])).toBe(east);
});

test('ignores a line outside the radius', () => {
    expect(find([], [segmentBetween(pointAt('west', -100, 20), pointAt('east', 100, 20))])).toBeNull();
});

test('groups the points and lines of an activity', () => {
    const first = { ...pointAt('first', 0), activity_id: 'a' };
    const second = { ...pointAt('second', 5), activity_id: 'a' };
    const other = { ...pointAt('other', 9), activity_id: 'b' };
    const noActivity = pointAt('none', 12);
    const inside = segmentBetween(first, second);
    const across = segmentBetween(second, other);

    const index = createHoverIndex([first, second, other, noActivity], [inside, across]);

    expect(index.activity('a')).toEqual({ points: [first, second], segments: [inside] });
    expect(index.activity('b')).toEqual({ points: [other], segments: [] });
    expect(index.activity('missing')).toEqual({ points: [], segments: [] });
});

test('finds nothing when there is nothing to hover', () => {
    expect(find([], [])).toBeNull();
});

test('still finds a point when zoomed far out with many cells in range', () => {
    const point = pointAt('near', 0);

    expect(createHoverIndex([point], []).find(LNG, LAT, 2, RADIUS)).toBe(point);
});

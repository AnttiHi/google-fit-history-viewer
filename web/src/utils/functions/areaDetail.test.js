import { mergeAreaDetail } from './areaDetail';

const point = (name, time, lat, lng) => ({ name, time, geojson: { coordinates: [lat, lng] } });
const names = (points) => points.map((p) => p.name);

const bounds = [25, 65, 26, 66];

test('keeps the points as they are without an area', () => {
    const points = [point('a', 1, 65.5, 25.5)];

    expect(mergeAreaDetail(points, null)).toBe(points);
});

test('replaces the points inside the area and keeps the time order', () => {
    const thinned = [
        point('before', 1, 64, 25.5),
        point('replaced', 3, 65.5, 25.5),
        point('between', 5, 65.5, 27),
    ];
    const detail = [2, 3, 4, 6].map((time) => point(`detail ${time}`, time, 65.5, 25.5));

    expect(names(mergeAreaDetail(thinned, { bounds, points: detail })))
        .toEqual(['before', 'detail 2', 'detail 3', 'detail 4', 'between', 'detail 6']);
});

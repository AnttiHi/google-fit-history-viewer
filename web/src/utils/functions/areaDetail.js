const isInside = ([minLng, minLat, maxLng, maxLat], [lat, lng]) => (
    lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat
);

// Swaps the thinned points inside an area for all of its points. Both lists are in time
// order and so is the result, as lines are drawn between neighbouring points.
function mergeAreaDetail(thinnedPoints, area) {
    if (!area) return thinnedPoints;

    const merged = [];
    let next = 0;
    for (const point of thinnedPoints) {
        if (isInside(area.bounds, point.geojson.coordinates)) continue;
        while (next < area.points.length && area.points[next].time <= point.time) merged.push(area.points[next++]);
        merged.push(point);
    }
    while (next < area.points.length) merged.push(area.points[next++]);

    return merged;
}

export { mergeAreaDetail };

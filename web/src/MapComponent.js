import React, { useCallback, useEffect, useState, useMemo } from "react";
import { DeckGL } from "@deck.gl/react";
import { ScatterplotLayer, LineLayer} from "@deck.gl/layers";
import {HeatmapLayer} from "@deck.gl/aggregation-layers";
import { Map } from "react-map-gl/mapbox";
import "mapbox-gl/dist/mapbox-gl.css";
import LayerControls from './LayerControls';
import DateRangeSlider from "./DateRangeSlider";
import LoadingDialog from "./LoadingDialog";
import { getBearing } from "./utils/functions/getBearing";
import { hslToRgb } from "./utils/functions/hslToRgb";

const MAPBOX_TOKEN = process.env.REACT_APP_MAPBOX_TOKEN;

export default function MapComponent() {
    const [startDate, setStartDate] = useState(new Date(1000000000000));
    const [endDate, setEndDate] = useState(new Date());
    const dateFilterStart = startDate.getTime();
    const dateFilterEnd = endDate.getTime();
    const [dateFilter, setDateFilter] = useState([dateFilterStart, dateFilterEnd]);
    const [sliderValue, setSliderValue] = useState([startDate.getTime(), endDate.getTime()]);

    const [layers, setLayers] = useState({
        map: { visible: true, opacity: 100, style: "mapbox://styles/mapbox/dark-v11" },
        lines: { visible: true, opacity: 20, width: 1 },
        points: { visible: false, opacity: 50, size: 1 },
        heatmap: { visible: true, opacity: 100, radius: 30, intensity: 1, threshold: 0.03 },
    });
    const updateLayer = useCallback((id, changes) => {
        setLayers((prev) => ({ ...prev, [id]: { ...prev[id], ...changes } }));
    }, []);

    // DeckGL overrides the style prop of its Map child, so opacity is set on the canvas.
    const [mapInstance, setMapInstance] = useState(null);
    const mapOpacity = layers.map.opacity;
    useEffect(() => {
        if (mapInstance) mapInstance.getCanvas().style.opacity = mapOpacity / 100;
    }, [mapInstance, mapOpacity]);
    const [data, setData] = useState({ geoData: [], roadsData: [] });
    const [loadProgress, setLoadProgress] = useState({ loaded: 0, total: null, status: "loading" });

    const [viewState, setViewState] = useState({
        longitude: 25.5,
        latitude: 65,
        zoom: 10,
        pitch: 0,
        bearing: 0,
    });

    useEffect(() => {
        let allGeoData = [];
        let currentPage = 1;
        const pageSize = 500000;

        const fetchTimestamps = async () => {
            const response = await fetch('http://localhost:3001/timestamps');
            const timestampData = await response.json();

            if (!timestampData?.first_timestamp || !timestampData?.last_timestamp) return;

            setStartDate(new Date(timestampData.first_timestamp));
            setEndDate(new Date(timestampData.last_timestamp));
        };

        const fetchTotal = async () => {
            const response = await fetch('http://localhost:3001/locations/count');
            if (!response.ok) throw new Error(`Point count request failed: ${response.status}`);
            const { count } = await response.json();

            setLoadProgress((prev) => ({ ...prev, total: count }));
        };

        const fetchPage = async (page) => {
            const response = await fetch(`http://localhost:3001/locations?page=${page}&limit=${pageSize}`);
            if (!response.ok) throw new Error(`Location request failed: ${response.status}`);
            const pageData = await response.json();

            const enrichedData = pageData.map(d => ({
                ...d,
                message: new Date(d.timestamp).toLocaleString()
            }))

            allGeoData = [...allGeoData, ...enrichedData];

            setData((prev) => ({ ...prev, geoData: [...allGeoData] }));
            const finished = pageData.length < pageSize;
            setLoadProgress((prev) => ({
                ...prev,
                loaded: allGeoData.length,
                status: finished ? "done" : "loading",
            }));
            console.log("page: ", page);
            if (!finished) await fetchPage(page + 1);
        };
        fetchTimestamps().catch((err) => console.warn(err));
        // The total only completes the dialog, so the points still load without it.
        fetchTotal().catch((err) => console.warn(err));
        fetchPage(currentPage).catch((err) => {
            console.error(err);
            setLoadProgress((prev) => ({ ...prev, status: "failed" }));
        });

    }, []);

    useEffect(() => {
        if (!startDate || !endDate) return;

        const range = [
            startDate.getTime(),
            endDate.getTime(),
        ];

        setSliderValue(range);
        setDateFilter(range);
    }, [startDate, endDate]);

    const dotSize = Math.max(layers.points.size, (layers.points.size * 10000) / Math.pow(2, viewState.zoom));
    const MAX_DISTANCE = 0.0005;
    const MAX_TIME = 1000000;
    const remapValue = (value, minInput, maxInput, minOutput, maxOutput) => {
        const clampedValue = Math.max(minInput, Math.min(maxInput, value));

        const logMin = Math.log(minInput);
        const logMax = Math.log(maxInput);
        const logValue = Math.log(clampedValue);

        return maxOutput - ((logValue - logMin) / (logMax - logMin)) * (maxOutput - minOutput);
    };

    // A layer that is off is left out of the deck entirely, so it costs no drawing or aggregation.
    const linesVisible = layers.lines.visible;
    const lines = useMemo(() => {
        if (!linesVisible || !data?.geoData || data.geoData.length < 2) return [];

        const lineSegments = [];

        for (let i = 0; i < data.geoData.length - 1; i++) {
            const p1 = data.geoData[i].geojson.coordinates;
            const p2 = data.geoData[i + 1].geojson.coordinates;

            const dist = Math.sqrt(Math.pow(p2[0] - p1[0], 2) + Math.pow(p2[1] - p1[1], 2));
            const timeDifference =
                new Date(data.geoData[i + 1].timestamp).getTime() -
                new Date(data.geoData[i].timestamp).getTime();

            const currentTimestamp = new Date(data.geoData[i].timestamp).getTime();
            if (
                timeDifference > 0 &&
                timeDifference < MAX_TIME &&
                dist < MAX_DISTANCE &&
                currentTimestamp >= dateFilter[0] &&
                currentTimestamp <= dateFilter[1]
            ) {
                lineSegments.push({
                    sourcePosition: [p1[1], p1[0]],
                    targetPosition: [p2[1], p2[0]],
                    bearing: getBearing([p1[1], p1[0]], [p2[1], p2[0]]),
                    dist,
                    timeDifference
                });
            }
        }

        return lineSegments;
    }, [data.geoData, dateFilter, linesVisible]);

    const { opacity: lineOpacity, width: lineWidth } = layers.lines;
    const lineLayer = useMemo(() => {
        if (!linesVisible) return null;

        return new LineLayer({
            id: "line-layer",
            data: lines,
            getSourcePosition: (d) => d.sourcePosition,
            getTargetPosition: (d) => d.targetPosition,
            getColor: (d) => {
                const degrees = d.bearing;
                const hue = degrees % 360;
                return hslToRgb(hue, 40, 50);
            },
            opacity: lineOpacity / 100,
            getWidth: (d) => remapValue(d.dist, 0.001, 0.1, 10, lineWidth),
            pickable: false,
            updateTriggers: {
                getWidth: lineWidth,
            },
        });
    }, [lines, lineWidth, lineOpacity, linesVisible]);

    const pointsVisible = layers.points.visible;
    const heatmapVisible = layers.heatmap.visible;
    const pointsNeeded = pointsVisible || heatmapVisible;
    const filteredPoints = useMemo(() => {
        if (!pointsNeeded) return [];

        return data.geoData.filter(d => {
            const t = new Date(d.timestamp).getTime();
            return t >= dateFilter[0] && t <= dateFilter[1];
        });
    }, [data.geoData, dateFilter, pointsNeeded]);

    const pointOpacity = layers.points.opacity;
    const scatterLayer = useMemo(() => {
        if (!pointsVisible) return null;

        return new ScatterplotLayer({
            id: "scatterplot-layer",
            data: filteredPoints,
            getPosition: (d) => [d.geojson.coordinates[1], d.geojson.coordinates[0]],
            getRadius: dotSize,
            getFillColor: (d) => {
                const t = d.type || 0;
                if (t === "Walking") {
                    return [222, 111, 50];
                } else if (t === "Running") {
                    return [40, 90, 244]
                } else if (t === "Biking") {
                    return [150, 70, 222];
                } else {
                    return [200, 255, 120];
                }
            },
            opacity: pointOpacity / 100,
            pickable: true,
            // onHover: updateTooltip,
        });
    }, [filteredPoints, dotSize, pointOpacity, pointsVisible]);

    const { opacity: heatmapOpacity, radius: radiusPixels, intensity, threshold } = layers.heatmap;
    const heatLayer = useMemo(() => {
        if (!heatmapVisible) return null;

        return new HeatmapLayer({
            id: "heatmap-layer",
            data: filteredPoints,
            getPosition: (d) => [d.geojson.coordinates[1], d.geojson.coordinates[0]],
            getWeight: 1,
            radiusPixels,
            intensity,
            threshold,
            opacity: heatmapOpacity / 100,
        })
    }, [filteredPoints, radiusPixels, intensity, threshold, heatmapOpacity, heatmapVisible]);

    // const tooltip = document.createElement('div');
    // tooltip.style.position = 'absolute';
    // tooltip.style.zIndex = 1;
    // tooltip.style.pointerEvents = 'none';
    // document.body.append(tooltip);

    // function updateTooltip({ object, x, y }) {
    //     if (object) {
    //         tooltip.style.display = 'block';
    //         tooltip.style.left = `${x}px`;
    //         tooltip.style.top = `${y}px`;
    //         tooltip.innerText = object.message;
    //     } else {
    //         tooltip.style.display = 'none';
    //     }
    // }

    function getTooltip({ object }) {
        return object && object.message;
    }

    return (
        <div style={{ position: 'relative', width: '100%', height: '100vh' }}>
            <DeckGL
                viewState={viewState}
                controller={true}
                layers={[lineLayer, scatterLayer, heatLayer]}
                onViewStateChange={({ viewState }) => setViewState(viewState)}
                getTooltip={getTooltip}
                style={{ width: '100%', height: '100%' }}
            >
                {layers.map.visible && (
                    <Map
                        mapboxAccessToken={MAPBOX_TOKEN}
                        mapStyle={layers.map.style}
                        ref={setMapInstance}
                    />
                )}
            </DeckGL>
            {loadProgress.status !== "done" && (
                <LoadingDialog
                    loaded={loadProgress.loaded}
                    total={loadProgress.total}
                    failed={loadProgress.status === "failed"}
                />
            )}
            <div
                style={{
                    position: 'absolute',
                    top: 10,
                    left: 0,
                    right: 0,
                    display: 'flex',
                    alignItems: 'center',
                    paddingLeft: 10,
                    paddingRight: 10,
                    pointerEvents: 'none',
                }}
            >
                <div style={{ flex: 1, pointerEvents: 'auto' }}>
                    <DateRangeSlider
                        sliderValue={sliderValue}
                        setSliderValue={setSliderValue}
                        setDateFilter={setDateFilter}
                        minDate={startDate.getTime()}
                        maxDate={endDate.getTime()}
                    />
                </div>
                <div style={{ marginLeft: 10, pointerEvents: 'auto' }}>
                    <LayerControls layers={layers} onChange={updateLayer} />
                </div>
            </div>
        </div>
    );
}


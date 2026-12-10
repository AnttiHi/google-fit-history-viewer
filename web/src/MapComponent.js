import React, { useCallback, useEffect, useState, useMemo } from "react";
import { DeckGL } from "@deck.gl/react";
import { ScatterplotLayer, LineLayer} from "@deck.gl/layers";
import {HeatmapLayer} from "@deck.gl/aggregation-layers";
import { Map } from "react-map-gl/mapbox";
import "mapbox-gl/dist/mapbox-gl.css";
import LayerControls from './LayerControls';
import { ActivityMenu, DateMenu } from "./FilterControls";
import LoadingDialog from "./LoadingDialog";
import SettingsMenu from "./SettingsMenu";
import usePersistentState from "./usePersistentState";
import { defaultActivityColor, hexToRgb } from "./utils/functions/color";
import { dateRangeToTimes, toLocalDate } from "./utils/functions/dates";
import { getBearing } from "./utils/functions/getBearing";
import { hslToRgb } from "./utils/functions/hslToRgb";

const MAPBOX_TOKEN = process.env.REACT_APP_MAPBOX_TOKEN;

const DEFAULT_LAYERS = {
    map: { visible: true, opacity: 100, style: "mapbox://styles/mapbox/dark-v11" },
    points: { visible: true, opacity: 50, size: 1 },
    lines: { visible: false, opacity: 20, width: 1 },
    heatmap: { visible: false, opacity: 100, radius: 30, intensity: 1, threshold: 0.03 },
};
const DEFAULT_OPEN_MENUS = { dates: true };
const DEFAULT_SETTINGS = { useLocationHistory: false };
const INITIAL_LOAD_PROGRESS = { loaded: 0, total: null, status: "loading" };
const API_URL = "http://localhost:3001";
const DEFAULT_DATE_RANGE = { from: "", to: "" };
const NO_ENTRIES = {};
const NO_ACTIVITIES = [];

const activityOf = (point) => point.type || "Other";

export default function MapComponent() {
    const [layers, setLayers] = usePersistentState("layers.v2", DEFAULT_LAYERS);
    const [dateRange, setDateRange] = usePersistentState("dateRange", DEFAULT_DATE_RANGE);
    const [hiddenActivities, setHiddenActivities] = usePersistentState("hiddenActivities", NO_ACTIVITIES);
    const [activityColors, setActivityColors] = usePersistentState("activityColors", NO_ENTRIES);
    const [openMenus, setOpenMenus] = usePersistentState("openMenus.v2", DEFAULT_OPEN_MENUS);
    const [settings, setSettings] = usePersistentState("settings", DEFAULT_SETTINGS);
    const updateSettings = useCallback((changes) => {
        setSettings((prev) => ({ ...prev, ...changes }));
    }, [setSettings]);
    const dataSource = settings.useLocationHistory ? "location_history" : "activity";

    const [dateLimits, setDateLimits] = useState({ min: "", max: "" });
    const [activities, setActivities] = useState(null);

    const dateFilter = useMemo(() => dateRangeToTimes(dateRange), [dateRange]);
    const hiddenSet = useMemo(() => new Set(hiddenActivities), [hiddenActivities]);

    // Only the changed fields are passed, since a delayed date commit can hold an old range.
    const updateDateRange = useCallback((changes) => {
        setDateRange((prev) => (
            Object.keys(changes).every((key) => prev[key] === changes[key]) ? prev : { ...prev, ...changes }
        ));
    }, [setDateRange]);
    const toggleMenu = useCallback((id) => {
        setOpenMenus((prev) => ({ ...prev, [id]: !prev[id] }));
    }, [setOpenMenus]);
    const updateActivityColor = useCallback((type, color) => {
        setActivityColors((prev) => ({ ...prev, [type]: color }));
    }, [setActivityColors]);
    const updateLayer = useCallback((id, changes) => {
        setLayers((prev) => ({ ...prev, [id]: { ...prev[id], ...changes } }));
    }, [setLayers]);

    // DeckGL overrides the style prop of its Map child, so opacity is set on the canvas.
    const [mapInstance, setMapInstance] = useState(null);
    const mapOpacity = layers.map.opacity;
    useEffect(() => {
        if (mapInstance) mapInstance.getCanvas().style.opacity = mapOpacity / 100;
    }, [mapInstance, mapOpacity]);
    const [data, setData] = useState({ geoData: [], roadsData: [] });
    const [loadProgress, setLoadProgress] = useState(INITIAL_LOAD_PROGRESS);

    const [viewState, setViewState] = useState({
        longitude: 25.5,
        latitude: 65,
        zoom: 10,
        pitch: 0,
        bearing: 0,
    });

    useEffect(() => {
        // Switching source cancels a load still running for the old one.
        const controller = new AbortController();
        const { signal } = controller;

        let allGeoData = [];
        let currentPage = 1;
        const pageSize = 500000;

        setData((prev) => ({ ...prev, geoData: [] }));
        setLoadProgress(INITIAL_LOAD_PROGRESS);
        setDateLimits({ min: "", max: "" });
        setActivities(null);

        const fetchJson = async (path, params = {}) => {
            const query = new URLSearchParams({ ...params, source: dataSource });
            const response = await fetch(`${API_URL}${path}?${query}`, { signal });
            if (!response.ok) throw new Error(`Request to ${path} failed: ${response.status}`);
            const body = await response.json();
            signal.throwIfAborted();
            return body;
        };

        const fetchTimestamps = async () => {
            const timestampData = await fetchJson("/timestamps");

            if (!timestampData?.first_timestamp || !timestampData?.last_timestamp) return;

            setDateLimits({
                min: toLocalDate(timestampData.first_timestamp),
                max: toLocalDate(timestampData.last_timestamp),
            });
        };

        const fetchActivities = async () => {
            setActivities(await fetchJson("/locations/types"));
        };

        const fetchTotal = async () => {
            const { count } = await fetchJson("/locations/count");

            setLoadProgress((prev) => ({ ...prev, total: count }));
        };

        const fetchPage = async (page) => {
            const pageData = await fetchJson("/locations", { page, limit: pageSize });

            const enrichedData = pageData.map(d => ({
                ...d,
                time: new Date(d.timestamp).getTime(),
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
        const ignoreCancelled = (handler) => (err) => {
            if (!signal.aborted) handler(err);
        };

        fetchTimestamps().catch(ignoreCancelled((err) => console.warn(err)));
        fetchActivities().catch(ignoreCancelled((err) => {
            console.warn(err);
            setActivities([]);
        }));
        // The total only completes the dialog, so the points still load without it.
        fetchTotal().catch(ignoreCancelled((err) => console.warn(err)));
        fetchPage(currentPage).catch(ignoreCancelled((err) => {
            console.error(err);
            setLoadProgress((prev) => ({ ...prev, status: "failed" }));
        }));

        return () => controller.abort();
    }, [dataSource]);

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
            const current = data.geoData[i];
            const next = data.geoData[i + 1];
            if (hiddenSet.has(activityOf(current)) || hiddenSet.has(activityOf(next))) continue;

            const p1 = current.geojson.coordinates;
            const p2 = next.geojson.coordinates;

            const dist = Math.sqrt(Math.pow(p2[0] - p1[0], 2) + Math.pow(p2[1] - p1[1], 2));
            const timeDifference = next.time - current.time;

            if (
                timeDifference > 0 &&
                timeDifference < MAX_TIME &&
                dist < MAX_DISTANCE &&
                current.time >= dateFilter[0] &&
                current.time <= dateFilter[1]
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
    }, [data.geoData, dateFilter, hiddenSet, linesVisible]);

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

        return data.geoData.filter(d =>
            d.time >= dateFilter[0] && d.time <= dateFilter[1] && !hiddenSet.has(activityOf(d))
        );
    }, [data.geoData, dateFilter, hiddenSet, pointsNeeded]);

    const pointOpacity = layers.points.opacity;
    const scatterLayer = useMemo(() => {
        if (!pointsVisible) return null;

        const rgbByType = {};
        const rgbOf = (type) => {
            if (!rgbByType[type]) rgbByType[type] = hexToRgb(activityColors[type] || defaultActivityColor(type));
            return rgbByType[type];
        };

        return new ScatterplotLayer({
            id: "scatterplot-layer",
            data: filteredPoints,
            getPosition: (d) => [d.geojson.coordinates[1], d.geojson.coordinates[0]],
            getRadius: dotSize,
            getFillColor: (d) => rgbOf(activityOf(d)),
            opacity: pointOpacity / 100,
            pickable: true,
            updateTriggers: {
                getFillColor: activityColors,
            },
            // onHover: updateTooltip,
        });
    }, [filteredPoints, dotSize, pointOpacity, pointsVisible, activityColors]);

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
            <SettingsMenu settings={settings} onChange={updateSettings} />
            <LayerControls
                layers={layers}
                onChange={updateLayer}
                openMenus={openMenus}
                onToggleMenu={toggleMenu}
                before={
                    <DateMenu
                        dateRange={dateRange}
                        limits={dateLimits}
                        onChange={updateDateRange}
                        open={Boolean(openMenus.dates)}
                        onToggle={toggleMenu}
                    />
                }
                after={
                    <ActivityMenu
                        activities={activities}
                        hidden={hiddenActivities}
                        colors={activityColors}
                        onHiddenChange={setHiddenActivities}
                        onColorChange={updateActivityColor}
                        open={Boolean(openMenus.activities)}
                        onToggle={toggleMenu}
                    />
                }
            />
        </div>
    );
}


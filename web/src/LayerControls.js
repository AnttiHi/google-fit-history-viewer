import React, { useState } from "react";
import "./LayerControls.css";

const MAP_STYLES = {
    Dark: "mapbox://styles/mapbox/dark-v11",
    Light: "mapbox://styles/mapbox/light-v11",
    Satellite: "mapbox://styles/mapbox/satellite-v9",
};

// Opacity starts at 1: a layer that should not be seen is switched off, not drawn at 0.
const OPACITY = { key: "opacity", label: "Opacity", min: 1, max: 100, step: 1, format: (v) => `${v}%` };

const LAYERS = [
    { id: "map", label: "Map", sliders: [OPACITY], hasStylePicker: true },
    {
        id: "lines",
        label: "Lines",
        sliders: [OPACITY, { key: "width", label: "Width", min: 0.2, max: 5, step: 0.2, format: (v) => v.toFixed(1) }],
    },
    {
        id: "points",
        label: "Points",
        sliders: [OPACITY, { key: "size", label: "Size", min: 0.2, max: 10, step: 0.2, format: (v) => v.toFixed(1) }],
    },
    {
        id: "heatmap",
        label: "Heatmap",
        sliders: [
            OPACITY,
            { key: "radius", label: "Radius", min: 1, max: 50, step: 1, format: (v) => `${v}px` },
            { key: "intensity", label: "Intensity", min: 0, max: 5, step: 0.1, format: (v) => v.toFixed(1) },
            { key: "threshold", label: "Threshold", min: 0, max: 1, step: 0.01, format: (v) => v.toFixed(2) },
        ],
    },
];

function LayerMenu({ layer, settings, onChange }) {
    const [expanded, setExpanded] = useState(false);
    const bodyId = `layer-menu-${layer.id}`;

    return (
        <section className={`layer-menu${settings.visible ? "" : " layer-menu--off"}`}>
            <div className="layer-menu__header">
                <button
                    type="button"
                    className="layer-menu__title"
                    aria-expanded={expanded}
                    aria-controls={bodyId}
                    onClick={() => setExpanded((prev) => !prev)}
                >
                    <span className={`layer-menu__chevron${expanded ? " layer-menu__chevron--open" : ""}`} aria-hidden="true" />
                    <span className="layer-menu__name">{layer.label}</span>
                    <span className="layer-menu__summary">{settings.visible ? `${settings.opacity}%` : "Off"}</span>
                </button>
                <label className="layer-switch">
                    <input
                        type="checkbox"
                        role="switch"
                        aria-label={`Show ${layer.label}`}
                        checked={settings.visible}
                        onChange={(e) => onChange(layer.id, { visible: e.target.checked })}
                    />
                    <span className="layer-switch__track" aria-hidden="true" />
                </label>
            </div>
            <div id={bodyId} className={`layer-menu__body${expanded ? " layer-menu__body--open" : ""}`}>
                <div className="layer-menu__controls">
                    {layer.sliders.map(({ key, label, min, max, step, format }) => (
                        <label key={key} className="layer-control">
                            <span className="layer-control__label">{label}</span>
                            <span className="layer-control__value">{format(settings[key])}</span>
                            <input
                                type="range"
                                min={min}
                                max={max}
                                step={step}
                                value={settings[key]}
                                onChange={(e) => onChange(layer.id, { [key]: parseFloat(e.target.value) })}
                            />
                        </label>
                    ))}
                    {layer.hasStylePicker && (
                        <label className="layer-control">
                            <span className="layer-control__label">Style</span>
                            <select value={settings.style} onChange={(e) => onChange(layer.id, { style: e.target.value })}>
                                {Object.entries(MAP_STYLES).map(([label, value]) => (
                                    <option key={value} value={value}>{label}</option>
                                ))}
                            </select>
                        </label>
                    )}
                </div>
            </div>
        </section>
    );
}

export default function LayerControls({ layers, onChange }) {
    return (
        <div className="layer-controls">
            {LAYERS.map((layer) => (
                <LayerMenu key={layer.id} layer={layer} settings={layers[layer.id]} onChange={onChange} />
            ))}
        </div>
    );
}

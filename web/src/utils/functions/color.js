import { hslToRgb } from "./hslToRgb";

const DEFAULT_ACTIVITY_COLORS = {
    Walking: "#de6f32",
    Running: "#285af4",
    Biking: "#9646de",
    Other: "#c8ff78",
};

function rgbToHex(rgb) {
    return `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function hexToRgb(hex) {
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

// h in degrees, s and v from 0 to 1.
function hsvToHex({ h, s, v }) {
    const f = (n) => {
        const k = (n + h / 60) % 6;
        return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
    };
    return rgbToHex([f(5), f(3), f(1)]);
}

function hexToHsv(hex) {
    const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
    const max = Math.max(r, g, b);
    const delta = max - Math.min(r, g, b);

    let h = 0;
    if (delta > 0) {
        if (max === r) h = ((g - b) / delta + 6) % 6;
        else if (max === g) h = (b - r) / delta + 2;
        else h = (r - g) / delta + 4;
    }

    return { h: h * 60, s: max === 0 ? 0 : delta / max, v: max };
}

// Types without a set default get a colour from their name, so it stays the same between visits.
function defaultActivityColor(type) {
    if (DEFAULT_ACTIVITY_COLORS[type]) return DEFAULT_ACTIVITY_COLORS[type];

    let hash = 0;
    for (const char of type) hash = (hash * 31 + char.charCodeAt(0)) % 360;
    return rgbToHex(hslToRgb(hash, 70, 55));
}

export { defaultActivityColor, hexToHsv, hexToRgb, hsvToHex };

import { useEffect, useRef, useState } from "react";

const STORAGE_PREFIX = "fit-history-viewer.";

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Stored values fill in the defaults, so options added later still get a value
// and anything stored in the wrong shape falls back to its default.
function mergeStored(defaults, stored) {
    if (isPlainObject(defaults)) {
        if (!isPlainObject(stored)) return defaults;

        const merged = { ...stored };
        for (const key of Object.keys(defaults)) {
            merged[key] = key in stored ? mergeStored(defaults[key], stored[key]) : defaults[key];
        }
        return merged;
    }
    if (Array.isArray(defaults)) return Array.isArray(stored) ? stored : defaults;
    return typeof stored === typeof defaults ? stored : defaults;
}

function readStored(key, defaults) {
    try {
        const stored = window.localStorage.getItem(STORAGE_PREFIX + key);
        return stored === null ? defaults : mergeStored(defaults, JSON.parse(stored));
    } catch (err) {
        console.warn(`Could not read saved setting "${key}":`, err);
        return defaults;
    }
}

export default function usePersistentState(key, defaults) {
    const [value, setValue] = useState(() => readStored(key, defaults));
    const savedValue = useRef(value);

    // Nothing is saved until the value changes, so untouched options follow new defaults.
    useEffect(() => {
        if (value === savedValue.current) return;
        savedValue.current = value;

        try {
            window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
        } catch (err) {
            console.warn(`Could not save setting "${key}":`, err);
        }
    }, [key, value]);

    return [value, setValue];
}

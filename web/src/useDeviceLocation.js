import { useEffect, useState } from "react";

// Follows the location of the device, as { longitude, latitude, accuracy } with the accuracy
// in metres. Null until it is known, and when the user or the browser does not allow it.
export default function useDeviceLocation() {
    const [location, setLocation] = useState(null);

    useEffect(() => {
        if (!navigator.geolocation) return undefined;

        const id = navigator.geolocation.watchPosition(
            ({ coords }) => setLocation({
                longitude: coords.longitude,
                latitude: coords.latitude,
                accuracy: coords.accuracy,
            }),
            (err) => {
                console.warn("Could not get the device location:", err.message);
                // Other errors can be a passing loss of signal, so the last location stays.
                if (err.code === err.PERMISSION_DENIED) setLocation(null);
            },
            { enableHighAccuracy: true }
        );
        return () => navigator.geolocation.clearWatch(id);
    }, []);

    return location;
}

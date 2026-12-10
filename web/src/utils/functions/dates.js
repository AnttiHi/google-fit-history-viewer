// Dates are yyyy-mm-dd strings in the user's time zone, as date inputs use them.
function toLocalDate(timestamp) {
    const date = new Date(timestamp);
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}

// An empty date leaves that end of the range open, so newly added data is not cut off.
function dateRangeToTimes({ from, to }) {
    return [
        from ? new Date(`${from}T00:00:00`).getTime() : -Infinity,
        to ? new Date(`${to}T23:59:59.999`).getTime() : Infinity,
    ];
}

export { dateRangeToTimes, toLocalDate };

const express = require("express");
const { Pool } = require("pg");
const cors = require("cors");
require('dotenv').config();

const app = express();
app.use(cors());

app.listen(3000, "0.0.0.0", () => {
    console.log("Server running on all interfaces");
});

const pool = new Pool({
    user: process.env.DB_USER,
    host: "db",
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: "5432",
});

const SOURCES = ["activity", "location_history"];
const DEFAULT_SOURCE = "activity";

// Timestamp ranges by source, read once at startup.
let cachedTimestamps = {};

async function fetchTimestamps() {
    try {
        const result = await pool.query(`
            SELECT source, MIN(timestamp) AS first_timestamp, MAX(timestamp) AS last_timestamp
            FROM locations
            GROUP BY source
        `);
        cachedTimestamps = Object.fromEntries(result.rows.map(row => [row.source, {
            first_timestamp: row.first_timestamp,
            last_timestamp: row.last_timestamp
        }]));
        console.log("Timestamps fetched:", cachedTimestamps);
    } catch (err) {
        console.error("Error fetching timestamps:", err);
        cachedTimestamps = {};
    }
}
console.log(process.env.DB_USER, process.env.DB_NAME, process.env.DB_PASSWORD);
fetchTimestamps();

app.get("/timestamps", async (req, res) => {
    try {
        const { source = DEFAULT_SOURCE } = req.query;
        if (!SOURCES.includes(source)) {
            return res.status(400).json({ error: `source must be one of: ${SOURCES.join(", ")}` });
        }
        res.json(cachedTimestamps[source] || { first_timestamp: null, last_timestamp: null });
    } catch (err) {
        console.error("Error serving timestamps:", err);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

app.get("/locations/count", async (req, res) => {
    try {
        const { source = DEFAULT_SOURCE } = req.query;
        if (!SOURCES.includes(source)) {
            return res.status(400).json({ error: `source must be one of: ${SOURCES.join(", ")}` });
        }
        const result = await pool.query(`SELECT COUNT(*)::int AS count FROM locations WHERE source = $1`, [source]);
        res.json({ count: result.rows[0].count });
    } catch (err) {
        console.error("Database query error:", err);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

app.get("/locations/types", async (req, res) => {
    try {
        const { source = DEFAULT_SOURCE } = req.query;
        if (!SOURCES.includes(source)) {
            return res.status(400).json({ error: `source must be one of: ${SOURCES.join(", ")}` });
        }
        const result = await pool.query(`
            SELECT COALESCE(type, 'Other') AS type, COUNT(*)::int AS count
            FROM locations
            WHERE source = $1
            GROUP BY 1
            ORDER BY count DESC, type ASC
        `, [source]);
        res.json(result.rows);
    } catch (err) {
        console.error("Database query error:", err);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

// Endpoint to get points within a bounding box
app.get("/locations", async (req, res) => {
    try {

        const { page = 1, limit = 100000, source = DEFAULT_SOURCE } = req.query; // Default to page 1, 1000 rows per request
        if (!SOURCES.includes(source)) {
            return res.status(400).json({ error: `source must be one of: ${SOURCES.join(", ")}` });
        }
        const offset = (page - 1) * limit;

        const result = await pool.query(`SELECT id, ST_AsGeoJSON(geom) AS geojson, timestamp, type, activity_id FROM locations WHERE source = $3 ORDER BY timestamp ASC, id ASC LIMIT $1 OFFSET $2`, [limit, offset, source]);

        console.log(`Query result: ${result.rows.length} rows found, page: ${page}`);

        // Format response properly
        const formattedData = result.rows.map(row => ({
            id: row.id,
            geojson: JSON.parse(row.geojson), // Convert GeoJSON string to object
            timestamp: row.timestamp, // Include timestamp in response
            type: row.type,
            activity_id: row.activity_id
        }));

        res.json(formattedData);
    } catch (err) {
        console.error("Database query error:", err);
        res.status(500).json({ error: "Internal Server Error" });
    }
});


app.listen(3001, () => console.log("Server running on port 3001"));


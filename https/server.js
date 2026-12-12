// Serves the web app and the API from one HTTPS address, as browsers only share the
// device's location with secure pages. The certificate is self-signed, so browsers warn about it.
const { execFileSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");
const { pipeline } = require("stream");

const PORT = 3443;
const WEB = { hostname: "web", port: 3000 };
const API = { hostname: "api", port: 3001 };
const API_PREFIX = "/api/";

// Kept in a volume, so that a certificate accepted on a phone stays the same.
const CERT_DIR = "/certs";
const KEY_FILE = path.join(CERT_DIR, "key.pem");
const CERT_FILE = path.join(CERT_DIR, "cert.pem");

if (!fs.existsSync(KEY_FILE) || !fs.existsSync(CERT_FILE)) {
    fs.mkdirSync(CERT_DIR, { recursive: true });
    execFileSync("openssl", [
        "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650",
        "-subj", "/CN=google-fit-history-viewer",
        "-addext", "subjectAltName=DNS:localhost",
        "-keyout", KEY_FILE, "-out", CERT_FILE,
    ]);
}

const server = https.createServer({ key: fs.readFileSync(KEY_FILE), cert: fs.readFileSync(CERT_FILE) }, (req, res) => {
    const isApi = req.url.startsWith(API_PREFIX);
    const upstream = http.request({
        ...(isApi ? API : WEB),
        method: req.method,
        path: isApi ? req.url.slice(API_PREFIX.length - 1) : req.url,
        headers: req.headers,
    }, (response) => {
        res.writeHead(response.statusCode, response.headers);
        pipeline(response, res, () => {});
    });

    upstream.on("error", (err) => {
        if (res.headersSent || res.destroyed) return res.destroy();
        console.error(`Request to ${req.url} failed:`, err.message);
        res.writeHead(502).end("The app is not ready yet, try again in a moment");
    });
    // Leaving the page or switching mode stops a load that is still running.
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
});

server.listen(PORT, () => console.log(`HTTPS server running on port ${PORT}`));

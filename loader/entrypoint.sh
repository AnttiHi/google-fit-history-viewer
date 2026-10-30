#!/bin/sh
set -e

# Find the first ZIP file in /data
ZIP_FILE=$(find /data -maxdepth 1 -type f -name "*.zip" | head -n 1)

if [ -z "$ZIP_FILE" ]; then
    echo "ERROR: No ZIP file found in /data"
    exit 1
fi

echo "Using ZIP file: $ZIP_FILE"

export DATA_ZIP="$ZIP_FILE"

# Start the original container command
exec "$@"
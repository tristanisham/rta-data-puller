"""Repack bounded GTFS tables from ZIP64 to standard ZIP for the importer."""
import sys
from zipfile import ZIP_DEFLATED, ZipFile

TABLES = {
    "routes.txt", "trips.txt", "shapes.txt", "feed_info.txt", "stops.txt",
    "stop_times.txt", "calendar.txt", "calendar_dates.txt",
}
LIMIT = 128 * 1024 * 1024

if len(sys.argv) != 3:
    raise SystemExit("Usage: python3 scripts/normalize-gtfs-zip.py input.zip output.zip")
with ZipFile(sys.argv[1]) as source:
    entries = [entry for entry in source.infolist() if entry.filename in TABLES]
    if len({entry.filename for entry in entries}) != len(entries):
        raise SystemExit("Duplicate GTFS tables")
    if sum(entry.file_size for entry in entries) > LIMIT:
        raise SystemExit("GTFS tables exceed 128 MiB")
    # Never extract filenames to the filesystem. Repack only known tables.
    with ZipFile(sys.argv[2], "x", compression=ZIP_DEFLATED, allowZip64=False) as target:
        for entry in entries:
            target.writestr(entry.filename, source.read(entry))

# Laketran integration
The network picker switches between separate maps, so matching route, trip, or
vehicle IDs cannot mix across agencies. Cleveland remains the default and its
live relay and 72-hour archive are unchanged.

## Schedule-only preview
1. Take the current HTTPS schedule ZIP from
   [Laketran's developer page](https://laketran.com/about-laketran/use-of-laketran-data/).
   Verify its service dates in `feed_info.txt`.
2. If published as ZIP64, run `python3 scripts/normalize-gtfs-zip.py input.zip standard.zip`.
   This copies only allowed tables and retains bounded validation.
3. Run `node scripts/import-schedule.mjs standard.zip FROM THROUGH public/laketran-schedule.json Laketran`
   and add `VITE_RTA_LAKETRAN=true` to the map's usual build settings.
   The generated assets are not committed. Ship them with the rest of the map.
   The schedule-only view makes no Laketran live requests.

## Optional live pilot
The agency's linked GTFS-Realtime producer serves plain HTTP only. The HTTPS
IP URL fails certificate validation, and the agency's separate HTTPS rider map
does not expose a documented HTTPS GTFS-Realtime endpoint. The HTTP feeds
carry no credentials, but their integrity cannot be authenticated. Prefer
a documented HTTPS feed from the agency before production. Do not disable TLS
validation or send customer data to the HTTP source.

A pilot requires explicit acceptance of the HTTP limitation plus a verified
Cloudflare fetch to the exact publisher IP. The implemented adapter accepts
only the three fixed URLs, rejects redirects, bounds input, filters future
timestamps and out-of-region vehicle positions, and sends no secrets.
`LAKETRAN_HTTP_ENABLED=true` on the existing live Worker and
`VITE_RTA_LAKETRAN_LIVE=true` in the map build both default to off. The existing
SQLite namespace uses a separate named instance. No additional Worker, Cron,
D1 or R2 is required. The browser checks every 15 seconds in the foreground;
Laketran gets at most one positions and one trips pull per minute and one
alerts pull per three minutes while someone is viewing it. Existing upstream
backoff is preserved. No raw feed is exposed or archived. Laketran replay is
intentionally not enabled; it needs a reliable source and separately measured
retention costs so Cleveland keeps its capacity.

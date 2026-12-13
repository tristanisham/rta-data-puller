# On-demand live view

Prefer Workers Free for a hard platform quota. The approved Cleveland deployment may use the existing Workers Paid account with an incremental RTA budget below $5/month; Cloudflare spending limits apply account-wide and must not be changed for this rollout. Monitor this Worker and its Durable Object separately and surface unexpected usage promptly. It has no scheduled triggers, D1, R2, or archive. Use a single SQLite Durable Object migration for the exported `LiveCoordinator` class and bind it as `LIVE_COORDINATOR`. The object's SQLite storage holds two small backoff timestamps, not feed data. Train/vehicle and trip reports are pulled only when viewed, at most once per feed per 15 seconds across all viewers; 429 and Retry-After are respected. On Workers Free, accept unavailability at quota rather than upgrading.

1. Bundle the relay using the repo's pinned esbuild: `npx --no-install esbuild src/live-worker.js --bundle --format=esm --platform=browser --external:cloudflare:workers --outfile=dist/rta-live.js`. Deploy the module with a `new_sqlite_classes` migration and only the Durable Object binding. Use a verified HTTPS workers.dev hostname.
2. Set the published GCRTA Swiftly vehicle and trip URLs as Worker secrets `VEHICLES_URL` and `TRIPS_URL`, never in Git or client assets. The relay allows only the known HTTPS source URLs and refuses redirects. Start with `LIVE_ENABLED=false`; verify settings and change it to `true` only after checking the account, budget and bindings.
3. Build the map with `VITE_RTA_LIVE_ENDPOINT=https://YOUR-RELAY.workers.dev/api/live npm run build`. Add only that exact origin to `connect-src` when deploying the build's static asset headers. The relay only grants CORS to `https://rta.tristanisham.com`. It exposes a trimmed map view, not raw files or arbitrary upstream requests. No signing or credentials are sent by the map.
4. Confirm live vehicles load and the source is visibly credited. Verify both no-reader behavior and a real 15-second viewer update. The archive stays off; the timeline is hidden in this mode, and no demo is substituted if the relay temporarily fails. To roll back, remove the relay endpoint from the deployed browser bundle and turn the relay off.

### Static schedule for route labels and nearby stops

Before a live map build, download the current **Schedule data** ZIP linked from the [GCRTA developer page](https://www.riderta.com/developers). Read `feed_info.txt` in the ZIP and verify the date window; use the dates published there, not a guessed range. Remove or move the previous generated file first (the importer intentionally does not overwrite it).

```sh
node scripts/import-schedule.mjs gcrta.zip START-YYYY-MM-DD END-YYYY-MM-DD public/live-schedule.json
```

The build packages this generated file as a same-origin static asset. Keep it out of Git and never route it through the archive Worker. Verify a labeled route and a real nearby stop before cutover. The interface draws a route's geometry when selected rather than drawing all routes on every poll. If the schedule is unavailable or expires, live vehicles can still load. Refresh the asset on schedule changes; no archive or backend is required.

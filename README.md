# Cleveland Transit Replay

A Cloudflare Worker for watching Greater Cleveland RTA reports and replaying recorded snapshots on a map. The original Go collector is preserved on [`archive/go-collector`](https://github.com/tristanisham/rta-data-puller/tree/archive/go-collector).

## Run the preview

With Node.js 24 or newer:

```sh
npm ci
npm test
npm run build
npm run dev
```

The default app runs with both upstream ingest and public display of real records disabled. The clearly labeled synthetic demo supports route selection, clickable vehicles, a timeline scrubber, jump-to-time, playback at different speeds, and service changes. It makes no transit feed or basemap requests. The route map uses versioned GCRTA shapes when loaded; it does not compute passenger itineraries.

## How it works

- One scheduled Worker collects vehicle positions, trip updates, trip modifications and service alerts at individually configured, approved intervals. It uses fixed HTTPS endpoint allowlists, a descriptive User-Agent, a bounded response, a per-feed collection claim, and `Retry-After`/backoff. Visitors never create upstream requests. The current scheduler is minute-granularity.
- D1 indexes every successful observation by feed and collection time, with the separate upstream header time. Private R2 keeps the exact protobuf bytes for every distinct response within a UTC day, with identical byte snapshots sharing an object. Realtime projections and static route schedules also live in R2. Neither original protobuf downloads nor proxying to providers are public features.
- Replay picks the latest observation at or before the chosen instant for each feed. It shows missing or stale feed states rather than showing later data or inventing motion. Marker timestamps are the source reports; the timeline uses collection time. A delay is unknown if there is no matching, sufficiently fresh prediction. Archived history starts when authorized collection begins or when compatible, licensed data is backfilled.
- The visible source is Greater Cleveland Regional Transit Authority, with Swiftly and Vontas identified where applicable. The app is independent and not endorsed by GCRTA.

Use [the launch checklist](docs/launch.md) before enabling actual collection or public replay. This branch is not a deployment. Existing repo licensing is unchanged; provider data has separate terms.

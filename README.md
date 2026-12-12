# Cleveland Transit Replay

A Cloudflare Worker with a Hono API for watching Greater Cleveland RTA reports and replaying recorded snapshots on a map.

The original Go source code is copyright © 2026 Tristan Isham. All rights reserved. It is located on [`archive/go-collector`](https://github.com/tristanisham/rta-data-puller/tree/archive/go-collector).

## Run the preview

With Node.js 24 or newer:

```sh
npm ci
npm test
npm run build
npm run dev
```

The default app runs with both upstream ingest and public display of real records disabled. The clearly labeled synthetic demo supports route selection, clickable vehicles, a timeline scrubber, jump-to-time, playback at different speeds, and service changes. It makes no transit feed requests. Street tiles are requested from OpenStreetMap on demand; use **Show streets** to turn them off. The street layer shows the current map, not historically dated streets. The route map uses versioned GCRTA shapes when loaded; it does not compute passenger itineraries.

## How it works

Hono handles the read-only JSON routes. A separate scheduled Worker handler collects feeds; the map is a Vite-built Leaflet frontend.

- One scheduled Worker collects vehicle positions, trip updates, trip modifications and service alerts at individually configured, approved intervals. It uses fixed HTTPS endpoint allowlists, a descriptive User-Agent, a bounded response, a per-feed collection claim, and `Retry-After`/backoff. Visitors never create upstream requests. The current scheduler is minute-granularity.
- D1 indexes every successful observation by feed and collection time, with the separate upstream header time. Private R2 keeps the exact protobuf bytes for every distinct response within a UTC day, with identical byte snapshots sharing an object. Realtime projections and static route schedules also live in R2. Neither original protobuf downloads nor proxying to providers are public features.
- Replay picks the latest observation at or before the chosen instant for each feed. It shows missing or stale feed states rather than showing later data or inventing motion. Marker timestamps are the source reports; the timeline uses collection time. A delay is unknown if there is no matching, sufficiently fresh prediction. Archived history starts when authorized collection begins or when compatible, licensed data is backfilled.
- The visible source is Greater Cleveland Regional Transit Authority, with Swiftly and Vontas identified where applicable. The app is independent and not endorsed by GCRTA.

## Deploy to Cloudflare

1. Run `npm ci`, `npm test`, and `npm run build` with Node.js 24 or newer.
2. In the Cloudflare account that owns `tristanisham.com`, create the `rta-replay-index` D1 database and the `rta-replay-private` R2 bucket. Keep the bucket private and apply `migrations/0001_archive.sql` to D1.
3. Deploy the `rta-replay` Worker with `npx --no-install cf deploy` after `npm run assets` (use the repository’s pinned CLI), bind both resources, and attach `rta.tristanisham.com` as its custom domain. Leave ingestion and real-data display disabled for the synthetic demo.
4. The street layer credits OpenStreetMap contributors and loads only visible tiles from the browser, using normal browser caching and referrers. Review the [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/); switch to a suitable tile host before sustained high traffic. Street tiles do not contain the bus data.
5. Before adding feed secrets or enabling collection and public replay, complete [the launch checklist](docs/launch.md), including provider permissions, retention and the dated static schedule import.

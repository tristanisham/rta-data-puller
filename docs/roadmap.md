# Transit Replay roadmap

## Map-first layout
- Fill the viewport with the map. On desktop, put a floating, collapsible pill-style panel down the left for routes, buses and selected-vehicle details. Switch to a bottom sheet on phones, and keep map attribution and controls unobstructed.
- Put address search and a separate **Use my location** action at the top. Keep the playback timeline along the bottom with rewind, fast-forward, jump to time and a clear return to live. Preserve the selected route when switching between live and replay.
- Clearly distinguish synthetic, latest reported and historical views. Street tiles are contemporary; archived route geometry and stop service should use the selected historical schedule.

## Find nearby routes
- Rank boardable stops, not route polylines. Use applicable dated GCRTA static GTFS stops, service calendars and stop times. Show serving routes and directions. Label straight-line distance as such unless walking directions are actually available.
- Ask for browser location only after a click. Use coordinates locally against a Cleveland-area stop index when feasible and don't save them or send them to analytics. Handle permission denial without blocking search.
- Choose a geocoder with terms and capacity that fit the site; disclose that submitted addresses go to that provider. Don't log addresses or mirror searches into analytics. Don't use the public Nominatim service for autocomplete. Accessible keyboard and touch controls, with a manual map fallback.

## Real feeds
- Verify approved cadence, retention, historic replay and any applicable end-user conditions for GCRTA's four feeds before enabling them. Keep GCRTA and feed-provider attribution separate from the OpenStreetMap street-layer credit.
- Pilot collection and expiry before opening public real-data access. Broad history can start only when approved capture begins or after permitted backfill.

# Full-screen transit map

The viewport is the map, with a floating routes-and-buses panel on desktop and a collapsible bottom sheet on phones. The map uses Leaflet in a Vite single-page app. The Hono API and the scheduled collector have separate entry points in the Worker. If collector permissions or scaling need to diverge, split it into a dedicated Cron Worker; it does not serve HTTP, and production polling remains disabled by default.

## Nearby stops

- Import an approved, dated static GTFS archive with `scripts/import-schedule.mjs` as before. The output now includes stop locations, boarding rules, serving routes and directions, service weekdays, and calendar additions/removals. Replay uses the selected Cleveland date; it shows routes scheduled on that date, not a walking itinerary or an exact next departure.
- The browser looks up nearby stops locally. Click **Use my location** to request permission, or **Pick a point** to choose a point without granting location. Geolocation is not transmitted to the app, saved, or used to recenter street tiles. Clicking a public stop deliberately pans the map; OpenStreetMap receives normal map tile requests for the viewed area.
- Search matches stop names even without an address dataset. For true street-address lookup, publish a **licensed** same-origin address index at `/address-index.json`, as an array of `{"name":"100 Example Street","lat":41.5,"lon":-81.7}` entries. Don't include names of occupants or other personal records. Keep it bounded to the service area. Searches and browser coordinates never get sent to a geocoder or analytics. No real address index is currently bundled.
- OpenStreetMap streets are contemporary and separately attributed. GCRTA, Swiftly and Vontas attribution is under Map & sources. Keep real feed collection and replay off until the launch criteria in `launch.md` are satisfied.

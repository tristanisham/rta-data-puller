# RTA Data Puller

A service written in Go for pulling and cleaning data from Cleveland's RTA API

## Copyright

Copyright 2026 Tristan Isham. All rights reserved. 

This code is predominantly written by hand and is [subject to copyright according to U.S. law](https://www.congress.gov/crs-product/LSB10922#:~:text=Do%20Copyrighted%20Works%20Require%20a%20Human%20Author%3F). 

If you would like to use this code for your own service, please read [LICENSE](./LICENSE) for terms. You must email me at my firstname@lastname.co. Without my explicit written consent, you are not granted a license. 

## Environment variables

```sh
# API key if referenced by feed URLs in .env.
RTA_API_KEY="e1610d01cd4aac87f63158c9321ddadc"

# Data URLs

# Vehicle positions feed URL (required).
RTA_VEHICLE_POS="https://api.goswift.ly/real-time/cleveland/gtfs-rt-vehicle-positions?apiKey=${RTA_API_KEY}"

# Trip updates feed URL (required).
RTA_TRIP_UPDATES="https://api.goswift.ly/real-time/cleveland/gtfs-rt-trip-updates?apiKey=${RTA_API_KEY}"

# Trip modifications feed URL (required).
RTA_TRIP_MODS="https://api.goswift.ly/real-time/cleveland/gtfs-rt-trip-modifications?apiKey=${RTA_API_KEY}"

# Service alerts feed URL (required).
RTA_ALERTS="https://gtfs-rt.gcrta.vontascloud.com/TMGTFSRealTimeWebService/Alert/Alerts.pb"

# Set to any nonempty value to enable debug logging.
# RTA_DEBUG=1

# Output directory. Defaults to the system temporary directory.
# DOWNLOAD_FOLDER="/path/to/downloads"

# Polling interval in seconds. Defaults to 15.
# DOWNLOAD_TICK=15
```
These are valid production values you can copy and paste into a `.env` file at the root of your cloned directory. These variables will also let you configure the application. 


## Build

To build this program for yourself, install [Go](https://go.dev) and run `go build .`. It will build the executable for your architecture and operating system in the root of the project directory. 

To build an executable without debugging symbols and references to your local filesystem, you can build with:
`go build -ldflags="-s -w" -trimpath .`
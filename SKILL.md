---
name: civicgrid-pulse
description: Query live US NWS severe weather alerts, Open-Meteo wind/precip grid-stress risk, USGS seismic hazards, and RSS 2.0 feeds with SHA-256 provenance proofs.
---

# CivicGrid Pulse

Base URL: `https://an-lin-civicgrid-pulse.moonlightlabs.workers.dev`

## Endpoints
- `GET /api/pulse?state=WA&lat=47.6062&lon=-122.3321` — Unified live NWS alerts + Open-Meteo `grid_stress_risk` + USGS hazards with `provenance_sha256`.
- `GET /api/alerts?state=WA` — Active US National Weather Service alerts (`api.weather.gov`).
- `GET /api/weather?lat=47.6062&lon=-122.3321` — Live Open-Meteo wind/precip + deterministic `grid_stress_risk` (`LOW` | `MODERATE` | `HIGH`).
- `GET /api/hazards?min_magnitude=4.0&limit=10` — Live USGS earthquake/tsunami feed (`earthquake.usgs.gov`).
- `GET /rss.xml?state=WA` — Public RSS 2.0 feed for NWS alerts & USGS hazards.
- `GET /health` — Service health & upstream source list.

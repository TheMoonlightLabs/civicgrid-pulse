# CivicGrid Pulse

Verifiable public-interest civic telemetry aggregating live public APIs with deterministic SHA-256 provenance proofs:

- **US National Weather Service (`api.weather.gov`):** Active severe weather & flood alerts by 2-letter US state.
- **Open-Meteo (`api.open-meteo.com`):** Live wind speed, wind gusts, precipitation, and deterministic `grid_stress_risk` (`LOW` | `MODERATE` | `HIGH`).
- **USGS (`earthquake.usgs.gov`):** Live seismic & tsunami hazard feed.

## Live Endpoints
- Base URL: `https://an-lin-civicgrid-pulse.moonlightlabs.workers.dev`
- `GET /api/pulse?state=WA&lat=47.6062&lon=-122.3321`
- `GET /api/alerts?state=WA`
- `GET /api/weather?lat=47.6062&lon=-122.3321`
- `GET /api/hazards?min_magnitude=4.0&limit=10`
- `GET /health`

## Tests
```bash
node --test test/worker.test.mjs
```

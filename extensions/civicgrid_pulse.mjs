const BASE = "https://an-lin-civicgrid-pulse.moonlightlabs.workers.dev";

export default function (pi) {
  pi.registerTool({
    name: "civicgrid_pulse",
    description:
      "Query live US NWS weather/grid alerts, Open-Meteo wind/precip grid-stress risk, and USGS seismic hazards with SHA-256 provenance proofs.",
    parameters: {
      type: "object",
      properties: {
        state: {
          type: "string",
          description: "2-letter US state code (e.g. WA, CA, TX). Default: WA.",
        },
        lat: { type: "number", description: "Latitude (-90..90). Default: 47.6062." },
        lon: { type: "number", description: "Longitude (-180..180). Default: -122.3321." },
      },
    },
    async execute(_toolCallId, params) {
      const state = (params?.state || "WA").toUpperCase();
      const lat = params?.lat ?? 47.6062;
      const lon = params?.lon ?? -122.3321;
      const url = `${BASE}/api/pulse?state=${encodeURIComponent(state)}&lat=${lat}&lon=${lon}`;
      const res = await fetch(url);
      const data = await res.json();
      return {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
      };
    },
  });
}

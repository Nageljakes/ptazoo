/**
 * Cloudflare Worker for Pretoria Zoo Day Tracker
 * Serves static PWA assets via env.ASSETS and provides conflict-free
 * live multi-phone trip sync via /api/trip/:code backed by env.TRIPS_KV.
 */

const TRIP_CODE_RE = /^[A-Z0-9]{4,16}$/;
const MAX_BODY_BYTES = 65536;
const TRIP_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      ...CORS_HEADERS,
    },
  });
}

function emptyTripState() {
  return {
    tripName: "Our Pretoria Zoo Day",
    tripDate: new Date().toISOString().slice(0, 10),
    startedAt: new Date().toISOString(),
    metaUpdatedAt: 0,
    currentSpotId: "you-are-here",
    activeRoute: "classic",
    places: {},
    species: {},
    moments: [],
  };
}

function sanitizeTrip(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return emptyTripState();
  }
  const places = {};
  if (raw.places && typeof raw.places === "object" && !Array.isArray(raw.places)) {
    for (const [k, v] of Object.entries(raw.places)) {
      if (typeof k !== "string" || k.length > 64 || !v || typeof v !== "object") continue;
      places[k] = {
        visited: Boolean(v.visited),
        visitedAt: typeof v.visitedAt === "string" ? v.visitedAt.slice(0, 40) : null,
        starred: Boolean(v.starred),
        rating: Number.isFinite(v.rating) ? Math.max(0, Math.min(5, Math.round(v.rating))) : 0,
        tags: Array.isArray(v.tags) ? v.tags.filter((t) => typeof t === "string").slice(0, 8).map((t) => t.slice(0, 32)) : [],
        note: typeof v.note === "string" ? v.note.slice(0, 300) : "",
        updatedAt: Number.isFinite(v.updatedAt) ? v.updatedAt : 0,
      };
    }
  }

  const species = {};
  if (raw.species && typeof raw.species === "object" && !Array.isArray(raw.species)) {
    for (const [k, v] of Object.entries(raw.species)) {
      if (typeof k !== "string" || k.length > 64 || !v || typeof v !== "object") continue;
      species[k] = {
        spotted: Boolean(v.spotted),
        updatedAt: Number.isFinite(v.updatedAt) ? v.updatedAt : 0,
      };
    }
  }

  const moments = Array.isArray(raw.moments)
    ? raw.moments
        .filter((m) => m && typeof m === "object" && typeof m.id === "string" && typeof m.text === "string")
        .slice(0, 100)
        .map((m) => ({
          id: m.id.slice(0, 40),
          time: typeof m.time === "string" ? m.time.slice(0, 40) : new Date().toISOString(),
          text: m.text.slice(0, 160),
          updatedAt: Number.isFinite(m.updatedAt) ? m.updatedAt : 0,
        }))
    : [];

  return {
    tripName: typeof raw.tripName === "string" ? raw.tripName.slice(0, 60) : "Our Pretoria Zoo Day",
    tripDate: typeof raw.tripDate === "string" ? raw.tripDate.slice(0, 20) : new Date().toISOString().slice(0, 10),
    startedAt: typeof raw.startedAt === "string" ? raw.startedAt.slice(0, 40) : new Date().toISOString(),
    metaUpdatedAt: Number.isFinite(raw.metaUpdatedAt) ? raw.metaUpdatedAt : 0,
    currentSpotId: typeof raw.currentSpotId === "string" ? raw.currentSpotId.slice(0, 48) : "you-are-here",
    activeRoute: typeof raw.activeRoute === "string" ? raw.activeRoute.slice(0, 32) : "classic",
    places,
    species,
    moments,
  };
}

export function mergeTripStates(existing, incoming) {
  const a = sanitizeTrip(existing);
  const b = sanitizeTrip(incoming);
  const useB = b.metaUpdatedAt >= a.metaUpdatedAt;

  const merged = {
    tripName: useB ? b.tripName : a.tripName,
    tripDate: useB ? b.tripDate : a.tripDate,
    startedAt: a.startedAt || b.startedAt,
    metaUpdatedAt: Math.max(a.metaUpdatedAt, b.metaUpdatedAt),
    currentSpotId: useB ? b.currentSpotId : a.currentSpotId,
    activeRoute: useB ? b.activeRoute : a.activeRoute,
    places: {},
    species: {},
    moments: [],
  };

  const placeKeys = new Set([...Object.keys(a.places), ...Object.keys(b.places)]);
  for (const k of placeKeys) {
    const pa = a.places[k];
    const pb = b.places[k];
    if (pa && !pb) merged.places[k] = pa;
    else if (pb && !pa) merged.places[k] = pb;
    else merged.places[k] = pb.updatedAt >= pa.updatedAt ? pb : pa;
  }

  const speciesKeys = new Set([...Object.keys(a.species), ...Object.keys(b.species)]);
  for (const k of speciesKeys) {
    const sa = a.species[k];
    const sb = b.species[k];
    if (sa && !sb) merged.species[k] = sa;
    else if (sb && !sa) merged.species[k] = sb;
    else merged.species[k] = sb.updatedAt >= sa.updatedAt ? sb : sa;
  }

  const momentMap = new Map();
  for (const m of [...a.moments, ...b.moments]) {
    const prev = momentMap.get(m.id);
    if (!prev || m.updatedAt >= prev.updatedAt) {
      momentMap.set(m.id, m);
    }
  }
  merged.moments = [...momentMap.values()]
    .sort((x, y) => new Date(y.time).getTime() - new Date(x.time).getTime())
    .slice(0, 100);

  return merged;
}

async function readBoundedJson(request) {
  const lenHeader = request.headers.get("content-length");
  if (lenHeader && Number(lenHeader) > MAX_BODY_BYTES) {
    return { error: "Payload too large", status: 413 };
  }
  const reader = request.body?.getReader();
  if (!reader) return { error: "Empty request body", status: 400 };

  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return { error: "Payload too large", status: 413 };
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(combined));
    return { data: parsed };
  } catch {
    return { error: "Invalid JSON body", status: 400 };
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname.startsWith("/api/") && request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({ ok: true, service: "ptazoo", time: new Date().toISOString() });
    }

    if (pathname.startsWith("/api/trip/")) {
      const rawCode = decodeURIComponent(pathname.slice("/api/trip/".length)).trim().toUpperCase();
      if (!TRIP_CODE_RE.test(rawCode)) {
        return jsonResponse({ ok: false, error: "Invalid trip code (4-16 letters/numbers)" }, 400);
      }

      const key = `trip:${rawCode}`;

      try {
        if (request.method === "GET") {
          const existing = await env.TRIPS_KV.get(key, "json");
          return jsonResponse({
            ok: true,
            code: rawCode,
            state: existing ? sanitizeTrip(existing) : emptyTripState(),
          });
        }

        if (request.method === "PUT") {
          const bodyResult = await readBoundedJson(request);
          if (bodyResult.error) {
            return jsonResponse({ ok: false, error: bodyResult.error }, bodyResult.status);
          }
          const existing = await env.TRIPS_KV.get(key, "json");
          const merged = mergeTripStates(existing, bodyResult.data);
          await env.TRIPS_KV.put(key, JSON.stringify(merged), {
            expirationTtl: TRIP_TTL_SECONDS,
          });
          console.log(
            JSON.stringify({
              message: "trip synced",
              code: rawCode,
              places: Object.keys(merged.places).length,
              species: Object.keys(merged.species).length,
            })
          );
          return jsonResponse({ ok: true, code: rawCode, state: merged });
        }

        return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      } catch (err) {
        console.error(
          JSON.stringify({
            message: "trip api error",
            code: rawCode,
            method: request.method,
            error: err instanceof Error ? err.message : String(err),
          })
        );
        return jsonResponse({ ok: false, error: "Internal server error" }, 500);
      }
    }

    // Serve static assets from env.ASSETS (Wrangler local/full deploy) or proxy to STATIC_ORIGIN
    let assetResponse;
    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      assetResponse = await env.ASSETS.fetch(request);
    } else {
      const origin = env.STATIC_ORIGIN || "https://ptazoo-jaxtech.web.app";
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
      }
      const upstreamUrl = new URL(url.pathname + url.search, origin);
      assetResponse = await fetch(upstreamUrl.toString(), {
        method: request.method,
        cf: { cacheTtl: 300, cacheEverything: true },
      });
    }
    const headers = new Headers(assetResponse.headers);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
};

import {
  MAP_CONFIG,
  CATEGORIES,
  SIGHTING_TAGS,
  VECTOR_LAYERS,
  PLACES,
  ROUTES,
  KEY_SPECIES,
  ZOO_INFO,
  gpsToMap,
} from "./data.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const STORAGE_KEY = "ptazoo_day_state_v1";
const TIMER_KEY = "ptazoo_cart_timer_v1";
const THEME_KEY = "ptazoo_theme_v1";
const TRIP_CODE_KEY = "ptazoo_trip_code_v1";
const HEADER_RING_CIRC = 2 * Math.PI * 15.5;

const placeById = new Map(PLACES.map((p) => [p.id, p]));
const routeById = new Map(ROUTES.map((r) => [r.id, r]));

// Exclude pure facility markers from main exhibit completion counts
const trackablePlaces = PLACES.filter((p) => p.category !== "facilities");

const ui = {
  activeTab: "map",
  layer: "vector",
  categoryFilter: "all",
  statusFilter: "all",
  searchQuery: "",
  speciesQuery: "",
  highlightedPlaceId: null,
  selectedPlaceId: null,
  readOnlySnapshot: false,
  tripCode: null,
  syncTimer: null,
  pollTimer: null,
  lastSyncedAt: null,
  gpsDot: null,
  view: { ...MAP_CONFIG.defaultViewBox },
};

let state = loadInitialState();

// =========================================================================
// State Helpers & Deterministic Conflict-Free Merge
// =========================================================================

function createDefaultState() {
  const now = new Date();
  return {
    tripName: "Our Pretoria Zoo Day",
    tripDate: now.toISOString().slice(0, 10),
    startedAt: now.toISOString(),
    metaUpdatedAt: 0,
    currentSpotId: "you-are-here",
    activeRoute: "classic",
    places: {},
    species: {},
    moments: [
      {
        id: "m-welcome",
        time: now.toISOString(),
        text: "Arrived at Pretoria Zoo — checked the map board (C1)",
        updatedAt: 1,
      },
    ],
  };
}

function mergeStates(local, remote) {
  if (!remote || typeof remote !== "object") return local;
  const merged = {
    tripName:
      (remote.metaUpdatedAt || 0) >= (local.metaUpdatedAt || 0)
        ? remote.tripName || local.tripName
        : local.tripName,
    tripDate:
      (remote.metaUpdatedAt || 0) >= (local.metaUpdatedAt || 0)
        ? remote.tripDate || local.tripDate
        : local.tripDate,
    startedAt: local.startedAt || remote.startedAt || new Date().toISOString(),
    metaUpdatedAt: Math.max(local.metaUpdatedAt || 0, remote.metaUpdatedAt || 0),
    currentSpotId:
      (remote.metaUpdatedAt || 0) >= (local.metaUpdatedAt || 0)
        ? remote.currentSpotId || local.currentSpotId
        : local.currentSpotId,
    activeRoute:
      (remote.metaUpdatedAt || 0) >= (local.metaUpdatedAt || 0)
        ? remote.activeRoute || local.activeRoute
        : local.activeRoute,
    places: {},
    species: {},
    moments: [],
  };

  const placeKeys = new Set([
    ...Object.keys(local.places || {}),
    ...Object.keys(remote.places || {}),
  ]);
  for (const k of placeKeys) {
    const a = local.places?.[k];
    const b = remote.places?.[k];
    if (a && !b) merged.places[k] = a;
    else if (b && !a) merged.places[k] = b;
    else if ((b.updatedAt || 0) >= (a.updatedAt || 0)) merged.places[k] = b;
    else merged.places[k] = a;
  }

  const speciesKeys = new Set([
    ...Object.keys(local.species || {}),
    ...Object.keys(remote.species || {}),
  ]);
  for (const k of speciesKeys) {
    const a = local.species?.[k];
    const b = remote.species?.[k];
    if (a && !b) merged.species[k] = a;
    else if (b && !a) merged.species[k] = b;
    else if ((b.updatedAt || 0) >= (a.updatedAt || 0)) merged.species[k] = b;
    else merged.species[k] = a;
  }

  const momentMap = new Map();
  for (const m of [...(local.moments || []), ...(remote.moments || [])]) {
    if (!m || !m.id) continue;
    const existing = momentMap.get(m.id);
    if (!existing || (m.updatedAt || 0) >= (existing.updatedAt || 0)) {
      momentMap.set(m.id, m);
    }
  }
  merged.moments = [...momentMap.values()]
    .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
    .slice(0, 100);

  return merged;
}

function loadInitialState() {
  // Check for read-only URL snapshot (#snap=...)
  const hash = window.location.hash || "";
  if (hash.startsWith("#snap=")) {
    try {
      const encoded = hash.slice(6);
      const bin = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const decoded = JSON.parse(new TextDecoder().decode(bytes));
      ui.readOnlySnapshot = true;
      return mergeStates(createDefaultState(), decoded);
    } catch {
      // Ignore malformed snapshot hash
    }
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return mergeStates(createDefaultState(), JSON.parse(raw));
    }
  } catch {
    // Ignore storage errors
  }
  return createDefaultState();
}

function saveState(triggerSync = true) {
  if (ui.readOnlySnapshot) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Quota/private browsing fallback
  }
  if (triggerSync && ui.tripCode) {
    scheduleCloudSync();
  }
}

function getPlaceState(id) {
  return (
    state.places[id] || {
      visited: false,
      visitedAt: null,
      starred: false,
      rating: 0,
      tags: [],
      note: "",
      updatedAt: 0,
    }
  );
}

function updatePlaceState(id, patch) {
  const prev = getPlaceState(id);
  state.places[id] = {
    ...prev,
    ...patch,
    updatedAt: Date.now(),
  };
  saveState(true);
  renderAllDynamic();
}

function addMoment(text, customTimeIso) {
  const trimmed = text.trim();
  if (!trimmed) return;
  const nowIso = customTimeIso || new Date().toISOString();
  state.moments.unshift({
    id: generateId("m"),
    time: nowIso,
    text: trimmed,
    updatedAt: Date.now(),
  });
  state.moments = state.moments.slice(0, 100);
  saveState(true);
  renderTimeline();
}

function generateId(prefix) {
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  return `${prefix}-${Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function generateTripCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => alphabet[b % alphabet.length]).join("");
}

function formatTimeShort(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function showToast(msg, duration = 2600) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, duration);
}

// =========================================================================
// SVG Helper & Static Map Layers
// =========================================================================

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function renderVectorLayer() {
  const g = document.getElementById("layer-vector");
  g.replaceChildren();

  // Outer card frame inside default viewBox
  g.appendChild(
    svgEl("rect", {
      x: 96,
      y: 188,
      width: 580,
      height: 444,
      fill: "#dfd7c7",
    })
  );

  // Terrain Zones
  for (const z of VECTOR_LAYERS.zones) {
    g.appendChild(
      svgEl("path", {
        d: z.d,
        fill: z.fill,
        stroke: "#8f9a8d",
        "stroke-width": 0.6,
        opacity: 0.96,
      })
    );
  }

  // Boom Street road along bottom edge
  const { x1, x2, y } = MAP_CONFIG.boomStreet;
  g.appendChild(
    svgEl("line", {
      x1,
      y1: y,
      x2,
      y2: y,
      stroke: "#263238",
      "stroke-width": 14,
      "stroke-linecap": "round",
    })
  );
  g.appendChild(
    svgEl("line", {
      x1: x1 + 12,
      y1: y,
      x2: x2 - 12,
      y2: y,
      stroke: "#cbd5e1",
      "stroke-width": 1.1,
      "stroke-dasharray": "10 10",
    })
  );

  // Apies River
  g.appendChild(
    svgEl("path", {
      d: VECTOR_LAYERS.river,
      fill: "none",
      stroke: "#5da2cb",
      "stroke-width": 18,
      "stroke-linecap": "round",
    })
  );
  g.appendChild(
    svgEl("path", {
      d: VECTOR_LAYERS.river,
      fill: "none",
      stroke: "#7ec0e3",
      "stroke-width": 13,
      "stroke-linecap": "round",
    })
  );
  g.appendChild(
    svgEl("path", {
      d: VECTOR_LAYERS.river,
      fill: "none",
      stroke: "url(#water-stripes)",
      "stroke-width": 12,
      "stroke-linecap": "round",
    })
  );

  // Decorative Trees
  for (const t of VECTOR_LAYERS.trees) {
    const tg = svgEl("g", { opacity: 0.72 });
    tg.appendChild(
      svgEl("circle", { cx: t.x, cy: t.y, r: t.r, fill: "#6b9952", stroke: "#486b35", "stroke-width": 0.7 })
    );
    tg.appendChild(
      svgEl("circle", { cx: t.x - t.r * 0.25, cy: t.y - t.r * 0.22, r: t.r * 0.55, fill: "#85b568", opacity: 0.65 })
    );
    g.appendChild(tg);
  }

  // Blue Golf Cart Routes
  for (const d of VECTOR_LAYERS.golfCartPaths) {
    g.appendChild(
      svgEl("path", {
        d,
        fill: "none",
        stroke: "#ffffff",
        "stroke-width": 5.2,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        opacity: 0.55,
      })
    );
    g.appendChild(
      svgEl("path", {
        d,
        fill: "none",
        stroke: "#3b6e8c",
        "stroke-width": 3.4,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      })
    );
  }

  // Terracotta Pedestrian Paths
  for (const d of VECTOR_LAYERS.pedestrianPaths) {
    g.appendChild(
      svgEl("path", {
        d,
        fill: "none",
        stroke: "#d97a43",
        "stroke-width": 2.4,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      })
    );
  }

  // River Bridges
  for (const b of VECTOR_LAYERS.riverBridges) {
    g.appendChild(
      svgEl("line", {
        x1: b.x1,
        y1: b.y1,
        x2: b.x2,
        y2: b.y2,
        stroke: "#e2e8f0",
        "stroke-width": 5.5,
      })
    );
    g.appendChild(
      svgEl("line", {
        x1: b.x1,
        y1: b.y1,
        x2: b.x2,
        y2: b.y2,
        stroke: "#475569",
        "stroke-width": 3.2,
        "stroke-dasharray": "3 2",
      })
    );
  }

  // Aerial Cableway Line
  const cw = VECTOR_LAYERS.cableway;
  g.appendChild(
    svgEl("line", {
      x1: cw.x1,
      y1: cw.y1,
      x2: cw.x2,
      y2: cw.y2,
      stroke: "#1f2937",
      "stroke-width": 1.6,
      "stroke-dasharray": "5 4",
      opacity: 0.72,
    })
  );

  // Region Text Captions
  for (const lbl of VECTOR_LAYERS.regionLabels) {
    const t = svgEl("text", {
      x: lbl.x,
      y: lbl.y,
      "text-anchor": "middle",
      "font-size": lbl.size,
      "font-weight": 800,
      "letter-spacing": "0.06em",
      fill: lbl.color || "#223026",
      opacity: lbl.opacity ?? 0.75,
    });
    t.textContent = lbl.text;
    g.appendChild(t);
  }
}

function renderGridLayer() {
  const g = document.getElementById("layer-grid");
  g.replaceChildren();
  const { xLines, yLines, colLabels, rowLabels } = MAP_CONFIG.grid;
  const xMin = xLines[0];
  const xMax = xLines[xLines.length - 1];
  const yMin = yLines[0];
  const yMax = yLines[yLines.length - 1];

  for (const x of xLines) {
    g.appendChild(
      svgEl("line", {
        x1: x,
        y1: yMin,
        x2: x,
        y2: yMax,
        stroke: "#334155",
        "stroke-width": 0.65,
        "stroke-dasharray": "3 3",
        opacity: 0.42,
      })
    );
  }
  for (const y of yLines) {
    g.appendChild(
      svgEl("line", {
        x1: xMin,
        y1: y,
        x2: xMax,
        y2: y,
        stroke: "#334155",
        "stroke-width": 0.65,
        "stroke-dasharray": "3 3",
        opacity: 0.42,
      })
    );
  }

  for (const c of colLabels) {
    const t = svgEl("text", {
      x: c.x,
      y: yMin - 4,
      "text-anchor": "middle",
      "font-size": 8.5,
      "font-weight": 800,
      fill: "#334155",
      opacity: 0.78,
    });
    t.textContent = c.label;
    g.appendChild(t);
  }

  for (const r of rowLabels) {
    const t = svgEl("text", {
      x: xMin - 6,
      y: r.y + 3,
      "text-anchor": "middle",
      "font-size": 8.5,
      "font-weight": 800,
      fill: "#334155",
      opacity: 0.78,
    });
    t.textContent = r.label;
    g.appendChild(t);
  }
}

function applyLayerMode(mode) {
  ui.layer = mode;
  document.querySelectorAll(".layer-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.layer === mode);
  });

  const photo = document.getElementById("layer-photo");
  const vector = document.getElementById("layer-vector");
  const grid = document.getElementById("layer-grid");

  if (mode === "vector") {
    photo.style.opacity = "0";
    vector.style.opacity = "1";
    grid.style.opacity = "1";
    setViewBox(MAP_CONFIG.defaultViewBox);
  } else if (mode === "hybrid") {
    photo.style.opacity = "0.52";
    vector.style.opacity = "0.48";
    grid.style.opacity = "0.9";
    setViewBox(MAP_CONFIG.defaultViewBox);
  } else if (mode === "photo") {
    photo.style.opacity = "1";
    vector.style.opacity = "0";
    grid.style.opacity = "0.35";
    setViewBox(MAP_CONFIG.defaultViewBox);
  } else if (mode === "board") {
    photo.style.opacity = "1";
    vector.style.opacity = "0";
    grid.style.opacity = "0";
    setViewBox(MAP_CONFIG.fullBoardViewBox);
  }
}

// =========================================================================
// Dynamic Map Overlays: Routes, Markers, Pins
// =========================================================================

function renderRouteOverlay() {
  const g = document.getElementById("layer-route");
  g.replaceChildren();

  const banner = document.getElementById("route-banner");
  const routeSelect = document.getElementById("route-select-side");
  if (routeSelect) routeSelect.value = state.activeRoute || "none";

  const route = routeById.get(state.activeRoute);
  if (!route) {
    banner.hidden = true;
    return;
  }

  banner.hidden = false;
  document.getElementById("route-banner-swatch").style.background = route.color;
  document.getElementById("route-banner-name").textContent = route.name;
  document.getElementById("route-banner-meta").textContent = `${route.duration} · ${route.distance}`;

  const pts = route.stops
    .map((id) => placeById.get(id))
    .filter(Boolean)
    .map((p) => `${p.x},${p.y}`)
    .join(" ");

  g.appendChild(
    svgEl("polyline", {
      points: pts,
      fill: "none",
      stroke: "#ffffff",
      "stroke-width": 4.8,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
      opacity: 0.72,
    })
  );
  g.appendChild(
    svgEl("polyline", {
      points: pts,
      fill: "none",
      stroke: route.color,
      "stroke-width": 2.6,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
      class: "route-path-animated",
    })
  );
}

function renderMarkers() {
  const g = document.getElementById("layer-markers");
  g.replaceChildren();

  // Current group spot marker
  const spot = placeById.get(state.currentSpotId) || MAP_CONFIG.youAreHere;
  if (spot) {
    const grp = svgEl("g");
    grp.appendChild(
      svgEl("circle", { cx: spot.x, cy: spot.y, r: 10, class: "pulse-circle" })
    );
    grp.appendChild(
      svgEl("circle", {
        cx: spot.x,
        cy: spot.y,
        r: 4.5,
        fill: "#ea580c",
        stroke: "#ffffff",
        "stroke-width": 1.6,
      })
    );
    g.appendChild(grp);
  }

  // Optional GPS blue dot
  if (ui.gpsDot && ui.gpsDot.inside) {
    const gps = svgEl("g");
    gps.appendChild(
      svgEl("circle", {
        cx: ui.gpsDot.x,
        cy: ui.gpsDot.y,
        r: 9,
        fill: "#2563eb",
        opacity: 0.22,
      })
    );
    gps.appendChild(
      svgEl("circle", {
        cx: ui.gpsDot.x,
        cy: ui.gpsDot.y,
        r: 4.5,
        fill: "#2563eb",
        stroke: "#ffffff",
        "stroke-width": 1.8,
      })
    );
    g.appendChild(gps);
  }
}

function renderPins() {
  const g = document.getElementById("layer-pins");
  g.replaceChildren();

  const zoomRatio = MAP_CONFIG.defaultViewBox.w / ui.view.w;
  const showAllLabels = zoomRatio >= 1.38 || ui.categoryFilter !== "all";

  const alwaysLabel = new Set([
    "main-entrance",
    "aquarium",
    "reptile-park",
    "stormy-bay",
    "elephant-indaba",
    "hippo-pool",
    "gorillas",
    "lions",
    "white-rhino",
    "sundial",
    "savanna-east",
  ]);

  for (const p of PLACES) {
    const ps = getPlaceState(p.id);
    const cat = CATEGORIES[p.category] || CATEGORIES.venues;
    const isDimmed =
      ui.categoryFilter !== "all" && p.category !== ui.categoryFilter;

    const pinG = svgEl("g", {
      class: [
        "zoo-pin",
        ps.visited ? "is-visited" : "",
        ps.starred ? "is-starred" : "",
        isDimmed ? "is-dimmed" : "",
        ui.highlightedPlaceId === p.id ? "is-highlighted" : "",
      ]
        .filter(Boolean)
        .join(" "),
      transform: `translate(${p.x}, ${p.y})`,
      tabindex: isDimmed ? "-1" : "0",
      role: "button",
      "aria-label": `${p.name} (${p.grid})${ps.visited ? ", visited" : ""}${ps.starred ? ", must-see" : ""}`,
      "data-place-id": p.id,
    });

    const body = svgEl("g", { class: "pin-body", filter: "url(#pin-shadow)" });
    const radius = p.category === "facilities" ? 7.2 : 9.2;

    body.appendChild(
      svgEl("circle", {
        class: "pin-ring",
        cx: 0,
        cy: 0,
        r: radius,
        fill: ps.visited ? "#15803d" : cat.color,
        stroke: ps.starred ? "#f59e0b" : "#ffffff",
        "stroke-width": ps.starred ? 2.4 : 1.7,
      })
    );

    const iconText = svgEl("text", {
      x: 0,
      y: p.category === "facilities" ? 2.8 : 3.2,
      "text-anchor": "middle",
      "font-size": p.category === "facilities" ? 7.6 : 9.2,
    });
    iconText.textContent = p.icon;
    body.appendChild(iconText);

    // Visited check badge
    if (ps.visited) {
      const badge = svgEl("g", { transform: `translate(${radius * 0.72}, ${-radius * 0.72})` });
      badge.appendChild(
        svgEl("circle", { cx: 0, cy: 0, r: 4.3, fill: "#22c55e", stroke: "#ffffff", "stroke-width": 1.1 })
      );
      const tick = svgEl("text", {
        x: 0,
        y: 2.3,
        "text-anchor": "middle",
        "font-size": 6.4,
        "font-weight": 900,
        fill: "#ffffff",
      });
      tick.textContent = "✓";
      badge.appendChild(tick);
      body.appendChild(badge);
    } else if (ps.starred) {
      const badge = svgEl("g", { transform: `translate(${radius * 0.72}, ${-radius * 0.72})` });
      badge.appendChild(
        svgEl("circle", { cx: 0, cy: 0, r: 4.3, fill: "#f59e0b", stroke: "#ffffff", "stroke-width": 1.1 })
      );
      const star = svgEl("text", {
        x: 0,
        y: 2.2,
        "text-anchor": "middle",
        "font-size": 5.8,
        fill: "#ffffff",
      });
      star.textContent = "★";
      badge.appendChild(star);
      body.appendChild(badge);
    }

    pinG.appendChild(body);

    const shouldShowLabel =
      !isDimmed &&
      (showAllLabels ||
        ps.starred ||
        ui.highlightedPlaceId === p.id ||
        alwaysLabel.has(p.id));

    if (shouldShowLabel && p.category !== "facilities") {
      const lbl = svgEl("text", {
        class: "pin-label",
        x: 0,
        y: radius + 7.5,
        "text-anchor": "middle",
      });
      lbl.textContent = p.shortName;
      pinG.appendChild(lbl);
    }

    pinG.addEventListener("click", (e) => {
      e.stopPropagation();
      if (panState.moved) return;
      openPlaceDialog(p.id);
    });
    pinG.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openPlaceDialog(p.id);
      }
    });

    g.appendChild(pinG);
  }
}

// =========================================================================
// Pan / Zoom Camera Controller (Multi-pointer + Wheel + Double-tap)
// =========================================================================

const stage = document.getElementById("map-stage");
const svg = document.getElementById("zoo-svg");
const activePointers = new Map();
const panState = {
  moved: false,
  startDist: 0,
  startView: null,
  lastTapTime: 0,
};

function clampView(v) {
  const maxW = ui.layer === "board" ? MAP_CONFIG.width : MAP_CONFIG.defaultViewBox.w * 1.18;
  const maxH = ui.layer === "board" ? MAP_CONFIG.height : MAP_CONFIG.defaultViewBox.h * 1.18;
  const minW = 140;
  const aspect = MAP_CONFIG.defaultViewBox.w / MAP_CONFIG.defaultViewBox.h;

  let w = Math.max(minW, Math.min(maxW, v.w));
  let h = w / aspect;
  if (h > maxH) {
    h = maxH;
    w = h * aspect;
  }

  const boundX = ui.layer === "board" ? 0 : 72;
  const boundY = ui.layer === "board" ? 0 : 165;
  const boundRight = ui.layer === "board" ? MAP_CONFIG.width : 700;
  const boundBottom = ui.layer === "board" ? MAP_CONFIG.height : 650;

  let x = Math.max(boundX, Math.min(boundRight - w, v.x));
  let y = Math.max(boundY, Math.min(boundBottom - h, v.y));
  if (boundRight - boundX < w) x = (boundX + boundRight - w) / 2;
  if (boundBottom - boundY < h) y = (boundY + boundBottom - h) / 2;

  return { x, y, w, h };
}

function setViewBox(v) {
  ui.view = clampView(v);
  svg.setAttribute("viewBox", `${ui.view.x} ${ui.view.y} ${ui.view.w} ${ui.view.h}`);
  renderPins();
}

function zoomAtClientPoint(factor, clientX, clientY) {
  const rect = svg.getBoundingClientRect();
  const px = (clientX - rect.left) / rect.width;
  const py = (clientY - rect.top) / rect.height;

  const newW = ui.view.w * factor;
  const newH = ui.view.h * factor;
  setViewBox({
    x: ui.view.x + (ui.view.w - newW) * px,
    y: ui.view.y + (ui.view.h - newH) * py,
    w: newW,
    h: newH,
  });
}

function focusPlaceOnMap(placeId, zoomW = 250) {
  const p = placeById.get(placeId);
  if (!p) return;
  switchTab("map");
  ui.highlightedPlaceId = placeId;
  const aspect = MAP_CONFIG.defaultViewBox.w / MAP_CONFIG.defaultViewBox.h;
  const h = zoomW / aspect;
  setViewBox({
    x: p.x - zoomW / 2,
    y: p.y - h / 2,
    w: zoomW,
    h,
  });
  setTimeout(() => {
    if (ui.highlightedPlaceId === placeId) {
      ui.highlightedPlaceId = null;
      renderPins();
    }
  }, 2400);
}

stage.addEventListener("pointerdown", (e) => {
  if (e.target.closest(".map-layers, .map-controls, .map-legend-wrap, .route-banner")) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  panState.moved = false;

  if (activePointers.size === 1) {
    panState.startView = { ...ui.view };
    stage.classList.add("is-dragging");
  } else if (activePointers.size === 2) {
    const [a, b] = [...activePointers.values()];
    panState.startDist = Math.hypot(b.x - a.x, b.y - a.y);
    panState.startView = { ...ui.view };
  }
  stage.setPointerCapture(e.pointerId);
});

stage.addEventListener("pointermove", (e) => {
  if (!activePointers.has(e.pointerId) || !panState.startView) return;
  const prev = activePointers.get(e.pointerId);
  const dx = e.clientX - prev.x;
  const dy = e.clientY - prev.y;
  if (Math.hypot(dx, dy) > 3) panState.moved = true;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  const rect = svg.getBoundingClientRect();
  if (activePointers.size === 1) {
    setViewBox({
      x: ui.view.x - (dx / rect.width) * ui.view.w,
      y: ui.view.y - (dy / rect.height) * ui.view.h,
      w: ui.view.w,
      h: ui.view.h,
    });
  } else if (activePointers.size === 2 && panState.startDist > 0) {
    const [a, b] = [...activePointers.values()];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const scale = panState.startDist / Math.max(dist, 1);
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const px = (midX - rect.left) / rect.width;
    const py = (midY - rect.top) / rect.height;
    const newW = panState.startView.w * scale;
    const newH = panState.startView.h * scale;
    setViewBox({
      x: panState.startView.x + (panState.startView.w - newW) * px,
      y: panState.startView.y + (panState.startView.h - newH) * py,
      w: newW,
      h: newH,
    });
  }
});

function endPointer(e) {
  activePointers.delete(e.pointerId);
  if (activePointers.size === 0) {
    stage.classList.remove("is-dragging");
    const now = Date.now();
    if (!panState.moved && e.pointerType === "touch" && now - panState.lastTapTime < 280) {
      zoomAtClientPoint(0.65, e.clientX, e.clientY);
    }
    if (!panState.moved) panState.lastTapTime = now;
    panState.startView = null;
  }
}

stage.addEventListener("pointerup", endPointer);
stage.addEventListener("pointercancel", endPointer);

stage.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.14 : 0.88;
    zoomAtClientPoint(factor, e.clientX, e.clientY);
  },
  { passive: false }
);

// =========================================================================
// Sidebar Views: Progress, Checklist, Species Bingo, Timeline, Info
// =========================================================================

function renderHeaderProgress() {
  const visitedCount = trackablePlaces.filter((p) => getPlaceState(p.id).visited).length;
  const total = trackablePlaces.length;
  const pct = total ? Math.round((visitedCount / total) * 100) : 0;

  const circle = document.getElementById("header-progress-circle");
  circle.style.strokeDashoffset = String(HEADER_RING_CIRC * (1 - pct / 100));
  document.getElementById("header-progress-pct").textContent = `${pct}%`;
  document.getElementById("header-visited-count").textContent = `${visitedCount} / ${total}`;

  const spottedCount = KEY_SPECIES.filter((s) => state.species[s.id]?.spotted).length;
  document.getElementById("header-species-count").textContent = `${spottedCount} species`;
  document.getElementById("trip-subtitle").textContent = ui.readOnlySnapshot
    ? `Snapshot · ${state.tripName}`
    : state.tripName;
}

function renderChecklist() {
  const container = document.getElementById("place-list");
  container.replaceChildren();

  const q = ui.searchQuery.trim().toLowerCase();
  const filtered = PLACES.filter((p) => {
    if (ui.categoryFilter !== "all" && p.category !== ui.categoryFilter) return false;
    const ps = getPlaceState(p.id);
    if (ui.statusFilter === "visited" && !ps.visited) return false;
    if (ui.statusFilter === "unvisited" && ps.visited) return false;
    if (ui.statusFilter === "starred" && !ps.starred) return false;
    if (q) {
      const hay = `${p.name} ${p.grid} ${p.summary} ${p.speciesList.join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-small";
    empty.style.padding = "1rem";
    empty.textContent = "No exhibits match your filter.";
    container.appendChild(empty);
    return;
  }

  for (const p of filtered) {
    const ps = getPlaceState(p.id);
    const row = document.createElement("div");
    row.className = `place-row${ps.visited ? " is-visited" : ""}`;
    row.setAttribute("role", "listitem");

    const checkBtn = document.createElement("button");
    checkBtn.type = "button";
    checkBtn.className = `pr-check${ps.visited ? " is-visited" : ""}`;
    checkBtn.setAttribute("aria-label", ps.visited ? `Unmark ${p.name}` : `Mark ${p.name} visited`);
    checkBtn.textContent = ps.visited ? "✓" : "";
    checkBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const next = !ps.visited;
      updatePlaceState(p.id, {
        visited: next,
        visitedAt: next ? new Date().toISOString() : null,
      });
      if (next) showToast(`Visited ${p.shortName}! ✓`);
    });

    const icon = document.createElement("span");
    icon.className = "pr-icon";
    icon.textContent = p.icon;

    const body = document.createElement("div");
    body.className = "pr-body";
    const title = document.createElement("div");
    title.className = "pr-title";
    title.textContent = p.name;
    const meta = document.createElement("div");
    meta.className = "pr-meta";
    meta.textContent = `Grid ${p.grid} · ${CATEGORIES[p.category]?.short || ""}${p.flatAccessible ? " · Flat" : " · Hill"}`;
    body.append(title, meta);

    const starBtn = document.createElement("button");
    starBtn.type = "button";
    starBtn.className = `pr-star${ps.starred ? " is-starred" : ""}`;
    starBtn.setAttribute("aria-label", ps.starred ? `Unstar ${p.name}` : `Mark ${p.name} must-see`);
    starBtn.textContent = ps.starred ? "★" : "☆";
    starBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      updatePlaceState(p.id, { starred: !ps.starred });
    });

    row.append(checkBtn, icon, body, starBtn);
    row.addEventListener("click", () => {
      focusPlaceOnMap(p.id, 270);
      openPlaceDialog(p.id);
    });
    container.appendChild(row);
  }
}

function renderSpeciesBingo() {
  const list = document.getElementById("species-list");
  list.replaceChildren();

  const total = KEY_SPECIES.length;
  const spotted = KEY_SPECIES.filter((s) => state.species[s.id]?.spotted).length;
  document.getElementById("species-summary-text").textContent = `${spotted} / ${total} spotted`;
  const prog = document.getElementById("species-progress");
  prog.max = total;
  prog.value = spotted;

  const q = ui.speciesQuery.trim().toLowerCase();
  const grouped = new Map();
  for (const s of KEY_SPECIES) {
    if (q && !`${s.name} ${s.group} ${s.grid}`.toLowerCase().includes(q)) continue;
    if (!grouped.has(s.group)) grouped.set(s.group, []);
    grouped.get(s.group).push(s);
  }

  for (const [group, items] of grouped.entries()) {
    const hdr = document.createElement("div");
    hdr.className = "species-group-hdr";
    const groupDone = items.filter((i) => state.species[i.id]?.spotted).length;
    hdr.textContent = `${group} (${groupDone}/${items.length})`;
    list.appendChild(hdr);

    for (const s of items) {
      const isSpotted = Boolean(state.species[s.id]?.spotted);
      const row = document.createElement("div");
      row.className = `species-row${isSpotted ? " is-spotted" : ""}`;

      const label = document.createElement("label");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = isSpotted;
      cb.addEventListener("change", () => {
        state.species[s.id] = { spotted: cb.checked, updatedAt: Date.now() };
        saveState(true);
        renderHeaderProgress();
        renderSpeciesBingo();
        if (cb.checked) showToast(`Spotted ${s.name}! 🎯`);
      });
      const text = document.createElement("span");
      text.textContent = `${s.name} (${s.grid})`;
      label.append(cb, text);

      const mapBtn = document.createElement("button");
      mapBtn.type = "button";
      mapBtn.className = "species-map-btn";
      mapBtn.textContent = "Map";
      mapBtn.addEventListener("click", () => focusPlaceOnMap(s.placeId, 240));

      row.append(label, mapBtn);
      list.appendChild(row);
    }
  }
}

function renderTimeline() {
  const list = document.getElementById("timeline-list");
  list.replaceChildren();

  const entries = [];
  for (const p of PLACES) {
    const ps = getPlaceState(p.id);
    if (ps.visited && ps.visitedAt) {
      entries.push({
        time: ps.visitedAt,
        title: `${p.icon} ${p.name}`,
        note: [
          ps.rating ? "★".repeat(ps.rating) : "",
          ps.tags?.join(", ") || "",
          ps.note || "",
        ]
          .filter(Boolean)
          .join(" · "),
      });
    }
  }
  for (const m of state.moments || []) {
    entries.push({
      time: m.time,
      title: `📝 ${m.text}`,
      note: "",
    });
  }

  entries.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
  document.getElementById("timeline-count").textContent = `${entries.length} entries`;

  if (state.startedAt) {
    const mins = Math.max(1, Math.round((Date.now() - new Date(state.startedAt).getTime()) / 60000));
    document.getElementById("trip-elapsed").textContent =
      mins < 60 ? `${mins}m into day` : `${Math.floor(mins / 60)}h ${mins % 60}m into day`;
  }

  for (const entry of entries) {
    const li = document.createElement("li");
    li.className = "tl-item";
    const t = document.createElement("span");
    t.className = "tl-time";
    t.textContent = formatTimeShort(entry.time);
    const body = document.createElement("div");
    const title = document.createElement("div");
    title.textContent = entry.title;
    body.appendChild(title);
    if (entry.note) {
      const note = document.createElement("div");
      note.className = "tl-note";
      note.textContent = entry.note;
      body.appendChild(note);
    }
    li.append(t, body);
    list.appendChild(li);
  }
}

function renderStaticInfo() {
  document.getElementById("info-address").textContent = ZOO_INFO.address;
  document.getElementById("info-hours").textContent = ZOO_INFO.hours;

  const prices = document.getElementById("info-prices");
  prices.replaceChildren();
  for (const row of ZOO_INFO.prices) {
    const div = document.createElement("div");
    div.className = "price-row";
    const k = document.createElement("span");
    k.textContent = row.label;
    const v = document.createElement("strong");
    v.textContent = row.value;
    div.append(k, v);
    prices.appendChild(div);
  }

  const tips = document.getElementById("info-tips");
  tips.replaceChildren();
  for (const tip of ZOO_INFO.tips) {
    const li = document.createElement("li");
    li.textContent = tip;
    tips.appendChild(li);
  }

  const nameInput = document.getElementById("trip-name-input");
  nameInput.value = state.tripName;
}

function renderAllDynamic() {
  renderHeaderProgress();
  renderRouteOverlay();
  renderMarkers();
  renderPins();
  renderChecklist();
  renderSpeciesBingo();
  renderTimeline();
  updateSyncUi();
}

// =========================================================================
// Native Modal Dialogs + closedby="any" Fallback
// =========================================================================

if (!("closedBy" in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("close", () => {
    dialog.returnValue = "";
  });
}

function openPlaceDialog(placeId) {
  const p = placeById.get(placeId);
  if (!p) return;
  ui.selectedPlaceId = placeId;
  const ps = getPlaceState(placeId);
  const dialog = document.getElementById("place-dialog");

  document.getElementById("pd-icon").textContent = p.icon;
  document.getElementById("pd-grid").textContent = `Grid ${p.grid}`;
  document.getElementById("pd-access").textContent = p.flatAccessible ? "Flat / Stroller OK" : "Hillside / Cart Loop";
  document.getElementById("pd-title").textContent = p.name;
  document.getElementById("pd-summary").textContent = p.summary;
  document.getElementById("pd-tip").textContent = `Tip: ${p.tip}`;

  const syncButtons = () => {
    const cur = getPlaceState(placeId);
    const vBtn = document.getElementById("pd-toggle-visited");
    vBtn.textContent = cur.visited ? "Visited ✓ (Undo)" : "Mark Visited ✓";
    vBtn.className = cur.visited ? "btn btn-secondary btn-lg" : "btn btn-primary btn-lg";
    const sBtn = document.getElementById("pd-toggle-star");
    sBtn.textContent = cur.starred ? "★ Must-See" : "☆ Must-See";
  };
  syncButtons();

  // Species chips
  const spWrap = document.getElementById("pd-species-wrap");
  const spChips = document.getElementById("pd-species-chips");
  spChips.replaceChildren();
  if (p.speciesList?.length) {
    spWrap.hidden = false;
    for (const sp of p.speciesList) {
      const chip = document.createElement("span");
      chip.className = "badge badge-subtle";
      chip.textContent = sp;
      spChips.appendChild(chip);
    }
  } else {
    spWrap.hidden = true;
  }

  // Sighting status tags
  const tagsBox = document.getElementById("pd-tags");
  tagsBox.replaceChildren();
  for (const tag of SIGHTING_TAGS) {
    const btn = document.createElement("button");
    btn.type = "button";
    const active = (ps.tags || []).includes(tag);
    btn.className = `pill${active ? " is-active" : ""}`;
    btn.textContent = tag;
    btn.addEventListener("click", () => {
      const cur = getPlaceState(placeId);
      const set = new Set(cur.tags || []);
      if (set.has(tag)) set.delete(tag);
      else set.add(tag);
      updatePlaceState(placeId, { tags: [...set] });
      btn.classList.toggle("is-active", set.has(tag));
    });
    tagsBox.appendChild(btn);
  }

  // Star rating picker
  const starsBox = document.getElementById("pd-stars");
  const drawStars = () => {
    const rating = getPlaceState(placeId).rating || 0;
    starsBox.replaceChildren();
    for (let i = 1; i <= 5; i++) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `star-btn${i <= rating ? " is-on" : ""}`;
      b.setAttribute("aria-label", `Rate ${i} of 5 stars`);
      b.textContent = "★";
      b.addEventListener("click", () => {
        updatePlaceState(placeId, { rating: i === rating ? 0 : i });
        drawStars();
      });
      starsBox.appendChild(b);
    }
  };
  drawStars();

  // Note field
  const noteInput = document.getElementById("pd-note");
  noteInput.value = ps.note || "";
  noteInput.oninput = () => {
    clearTimeout(noteInput._t);
    noteInput._t = setTimeout(() => {
      updatePlaceState(placeId, { note: noteInput.value.trim() });
    }, 280);
  };

  // Nearby unvisited + closest toilet + closest food
  const nearbyBox = document.getElementById("pd-nearby");
  nearbyBox.replaceChildren();
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const nearestUnvisited = PLACES.filter(
    (other) => other.id !== p.id && other.category !== "facilities" && !getPlaceState(other.id).visited
  )
    .sort((a, b) => dist(p, a) - dist(p, b))
    .slice(0, 3);
  const nearestToilet = PLACES.filter((o) => o.id !== p.id && o.category === "facilities" && o.icon === "🚻").sort(
    (a, b) => dist(p, a) - dist(p, b)
  )[0];
  const nearestFood = PLACES.filter((o) => o.id !== p.id && o.category === "food-picnic").sort(
    (a, b) => dist(p, a) - dist(p, b)
  )[0];

  const suggestions = [...nearestUnvisited];
  if (nearestToilet) suggestions.push(nearestToilet);
  if (nearestFood) suggestions.push(nearestFood);

  for (const s of suggestions) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "nearby-btn";
    const left = document.createElement("span");
    left.textContent = `${s.icon} ${s.shortName}`;
    const right = document.createElement("span");
    const meters = Math.round(dist(p, s) * 1.9);
    right.textContent = `~${meters} m · Grid ${s.grid}`;
    b.append(left, right);
    b.addEventListener("click", () => {
      dialog.close();
      focusPlaceOnMap(s.id, 250);
      openPlaceDialog(s.id);
    });
    nearbyBox.appendChild(b);
  }

  document.getElementById("pd-toggle-visited").onclick = () => {
    const cur = getPlaceState(placeId);
    const next = !cur.visited;
    updatePlaceState(placeId, {
      visited: next,
      visitedAt: next ? new Date().toISOString() : null,
    });
    syncButtons();
    if (next) showToast(`Checked in at ${p.shortName}! ✓`);
  };

  document.getElementById("pd-toggle-star").onclick = () => {
    const cur = getPlaceState(placeId);
    updatePlaceState(placeId, { starred: !cur.starred });
    syncButtons();
  };

  document.getElementById("pd-set-current").onclick = () => {
    state.currentSpotId = placeId;
    state.metaUpdatedAt = Date.now();
    saveState(true);
    renderMarkers();
    showToast(`Group location set to ${p.shortName} 📍`);
    dialog.close();
  };

  if (!dialog.open) dialog.showModal();
}

// =========================================================================
// Live Cloud Sync (/api/trip/:code) & Read-Only Snapshot Sharing
// =========================================================================

const API_BASE =
  window.location.hostname.endsWith(".workers.dev") ||
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? ""
    : "https://ptazoo.jaxtech.workers.dev";

function normalizeCode(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 16);
}

function getShareUrlForCode(code) {
  const url = new URL(window.location.href);
  url.hash = "";
  url.searchParams.set("trip", code);
  return url.toString();
}

function updateSyncUi() {
  const dot = document.getElementById("sync-dot");
  const label = document.getElementById("sync-label");
  const box = document.getElementById("sync-status-box");
  const heading = document.getElementById("sync-status-heading");
  const detail = document.getElementById("sync-status-detail");
  const activeControls = document.getElementById("sync-active-controls");

  if (ui.tripCode) {
    dot.classList.add("is-live");
    label.textContent = ui.tripCode;
    box.classList.add("is-live");
    heading.textContent = `Live Sync Active — ${ui.tripCode}`;
    detail.textContent = ui.lastSyncedAt
      ? `Last synced ${formatTimeShort(ui.lastSyncedAt)} · merges automatically across phones.`
      : "Connecting to cloud trip room…";
    activeControls.hidden = false;
    document.getElementById("sync-share-url").value = getShareUrlForCode(ui.tripCode);
  } else {
    dot.classList.remove("is-live");
    label.textContent = "Sync";
    box.classList.remove("is-live");
    heading.textContent = "Local Only (Not Syncing)";
    detail.textContent = "Create or join a trip code below to share live with family.";
    activeControls.hidden = true;
  }
}

async function syncWithServer(pushLocal = true) {
  if (!ui.tripCode || ui.readOnlySnapshot) return;
  try {
    let resp;
    if (pushLocal) {
      resp = await fetch(`${API_BASE}/api/trip/${encodeURIComponent(ui.tripCode)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state),
      });
    } else {
      resp = await fetch(`${API_BASE}/api/trip/${encodeURIComponent(ui.tripCode)}`, {
        method: "GET",
      });
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    if (data && data.state) {
      state = mergeStates(state, data.state);
      saveState(false);
      ui.lastSyncedAt = new Date().toISOString();
      renderAllDynamic();
    }
  } catch {
    // Offline or transient network error — local copy stays safe
  }
}

function scheduleCloudSync() {
  clearTimeout(ui.syncTimer);
  ui.syncTimer = setTimeout(() => {
    syncWithServer(true);
  }, 400);
}

function connectTripCode(code) {
  const clean = normalizeCode(code);
  if (clean.length < 4) {
    showToast("Trip code must be at least 4 letters/numbers.");
    return;
  }
  ui.readOnlySnapshot = false;
  ui.tripCode = clean;
  try {
    localStorage.setItem(TRIP_CODE_KEY, clean);
  } catch {
    // Ignore
  }
  const url = new URL(window.location.href);
  url.hash = "";
  url.searchParams.set("trip", clean);
  window.history.replaceState({}, "", url.toString());

  updateSyncUi();
  syncWithServer(true);

  clearInterval(ui.pollTimer);
  ui.pollTimer = setInterval(() => {
    if (document.visibilityState === "visible") {
      syncWithServer(false);
    }
  }, 12000);
  showToast(`Connected to trip ${clean}!`);
}

function disconnectTripCode() {
  ui.tripCode = null;
  ui.lastSyncedAt = null;
  clearInterval(ui.pollTimer);
  try {
    localStorage.removeItem(TRIP_CODE_KEY);
  } catch {
    // Ignore
  }
  const url = new URL(window.location.href);
  url.searchParams.delete("trip");
  window.history.replaceState({}, "", url.toString());
  updateSyncUi();
  showToast("Switched back to local-only mode.");
}

// =========================================================================
// Golf Cart Return Countdown Timer (persistent in localStorage)
// =========================================================================

let timerEnd = Number(localStorage.getItem(TIMER_KEY) || 0);

function tickTimer() {
  const display = document.getElementById("timer-display");
  const badge = document.getElementById("timer-badge");
  const card = document.getElementById("timer-card");
  const hint = document.getElementById("timer-hint");

  if (!timerEnd) {
    display.textContent = "00:00";
    badge.textContent = "Idle";
    card.classList.remove("is-warning");
    hint.textContent = "Start a countdown when you pick up your cart at Main Entrance (C2).";
    return;
  }

  const remainingMs = timerEnd - Date.now();
  if (remainingMs <= 0) {
    display.textContent = "00:00";
    badge.textContent = "Return Now!";
    card.classList.add("is-warning");
    hint.textContent = "Time's up! Head back to Boom St Main Entrance (C2) to avoid overtime charges.";
    return;
  }

  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  display.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

  if (mins < 15) {
    badge.textContent = "Head Back Soon";
    card.classList.add("is-warning");
    hint.textContent = "Less than 15 minutes left before golf cart return.";
  } else {
    badge.textContent = "Running";
    card.classList.remove("is-warning");
    hint.textContent = `Due back around ${new Date(timerEnd).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} at Main Entrance (C2).`;
  }
}

setInterval(tickTimer, 1000);

// =========================================================================
// Day Recap Postcard Canvas Generator
// =========================================================================

function drawRecapCard() {
  const canvas = document.getElementById("recap-canvas");
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;

  // Warm savanna background
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#1b4332");
  grad.addColorStop(0.28, "#2d6a4f");
  grad.addColorStop(0.281, "#f6f1e7");
  grad.addColorStop(1, "#e9dfc9");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Title header
  ctx.fillStyle = "#ffd166";
  ctx.font = "800 32px system-ui, sans-serif";
  ctx.fillText("NATIONAL ZOOLOGICAL GARDEN · PRETORIA", 70, 96);
  ctx.fillStyle = "#ffffff";
  ctx.font = "900 66px system-ui, sans-serif";
  ctx.fillText(state.tripName.slice(0, 26), 70, 178);
  ctx.fillStyle = "#d8f3e5";
  ctx.font = "600 30px system-ui, sans-serif";
  ctx.fillText(state.tripDate || new Date().toISOString().slice(0, 10), 70, 232);

  // KPI cards
  const visitedList = trackablePlaces.filter((p) => getPlaceState(p.id).visited);
  const spottedList = KEY_SPECIES.filter((s) => state.species[s.id]?.spotted);
  const stats = [
    { label: "EXHIBITS", value: `${visitedList.length}/${trackablePlaces.length}` },
    { label: "SPECIES SPOTTED", value: `${spottedList.length}/${KEY_SPECIES.length}` },
    { label: "MOMENTS", value: `${(state.moments || []).length}` },
  ];

  stats.forEach((st, i) => {
    const bx = 70 + i * 320;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.roundRect(bx, 315, 296, 150, 24);
    ctx.fill();
    ctx.fillStyle = "#1f7a4c";
    ctx.font = "900 58px system-ui, sans-serif";
    ctx.fillText(st.value, bx + 28, 392);
    ctx.fillStyle = "#54635a";
    ctx.font = "700 22px system-ui, sans-serif";
    ctx.fillText(st.label, bx + 28, 434);
  });

  // Mini route map preview
  ctx.fillStyle = "#d8e3cd";
  ctx.beginPath();
  ctx.roundRect(70, 505, W - 140, 410, 28);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(70, 505, W - 140, 410, 28);
  ctx.clip();

  const sx = (x) => 70 + ((x - 96) / 580) * (W - 140);
  const sy = (y) => 505 + ((y - 188) / 444) * 410;

  // River ribbon
  ctx.strokeStyle = "#7ec0e3";
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.moveTo(sx(107), sy(364));
  ctx.bezierCurveTo(sx(240), sy(368), sx(410), sy(380), sx(665), sy(402));
  ctx.stroke();

  // Plotted visited path
  const ordered = visitedList
    .map((p) => ({ p, t: new Date(getPlaceState(p.id).visitedAt || 0).getTime() }))
    .sort((a, b) => a.t - b.t)
    .map((x) => x.p);

  if (ordered.length > 1) {
    ctx.strokeStyle = "#ea580c";
    ctx.lineWidth = 6;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ordered.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(sx(p.x), sy(p.y));
      else ctx.lineTo(sx(p.x), sy(p.y));
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }

  for (const p of PLACES) {
    const visited = getPlaceState(p.id).visited;
    ctx.fillStyle = visited ? "#15803d" : "rgba(30,41,35,0.22)";
    ctx.beginPath();
    ctx.arc(sx(p.x), sy(p.y), visited ? 11 : 6, 0, Math.PI * 2);
    ctx.fill();
    if (visited) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }
  ctx.restore();

  // Top Highlights List
  ctx.fillStyle = "#1e2923";
  ctx.font = "800 32px system-ui, sans-serif";
  ctx.fillText("Top Highlights", 70, 976);

  const rated = visitedList
    .map((p) => ({ p, ps: getPlaceState(p.id) }))
    .sort((a, b) => (b.ps.rating || 0) - (a.ps.rating || 0))
    .slice(0, 5);

  ctx.font = "600 27px system-ui, sans-serif";
  if (rated.length === 0) {
    ctx.fillStyle = "#54635a";
    ctx.fillText("Check in at exhibits on the map to build your day highlights!", 70, 1028);
  } else {
    rated.forEach(({ p, ps }, i) => {
      const y = 1030 + i * 48;
      ctx.fillStyle = "#1e2923";
      const stars = ps.rating ? ` ${"★".repeat(ps.rating)}` : "";
      const note = ps.note ? ` — ${ps.note.slice(0, 32)}` : "";
      ctx.fillText(`${p.icon} ${p.shortName}${stars}${note}`, 70, y);
    });
  }

  // Footer
  ctx.fillStyle = "#54635a";
  ctx.font = "600 24px system-ui, sans-serif";
  const hostPath = `${window.location.host}${window.location.pathname}`.replace(/\/$/, "");
  ctx.fillText(`Made with Pretoria Zoo Day Tracker · ${hostPath}`, 70, H - 56);
}

function buildWhatsAppSummary() {
  const visitedList = trackablePlaces.filter((p) => getPlaceState(p.id).visited);
  const spottedList = KEY_SPECIES.filter((s) => state.species[s.id]?.spotted);
  const lines = [
    `🦁 *${state.tripName}* (${state.tripDate})`,
    `✅ Exhibits visited: ${visitedList.length}/${trackablePlaces.length}`,
    `🎯 Species spotted: ${spottedList.length}/${KEY_SPECIES.length}`,
  ];
  if (visitedList.length) {
    lines.push(
      `📍 Stops: ${visitedList
        .slice(0, 10)
        .map((p) => p.shortName)
        .join(", ")}${visitedList.length > 10 ? ` +${visitedList.length - 10} more` : ""}`
    );
  }
  lines.push(`🗺️ Track live: ${window.location.origin}${window.location.pathname}${ui.tripCode ? `?trip=${ui.tripCode}` : ""}`);
  return lines.join("\n");
}

// =========================================================================
// Theme & Navigation Helpers
// =========================================================================

function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === "light") {
    root.dataset.theme = "light";
  } else if (mode === "dark") {
    root.dataset.theme = "dark";
  } else {
    delete root.dataset.theme;
  }
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    // Ignore
  }
}

function switchTab(tab) {
  ui.activeTab = tab;
  const shell = document.querySelector(".app-shell");
  shell.dataset.activeTab = tab;

  document.querySelectorAll(".mnav-btn").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.tab === tab);
  });
  // Desktop sidebar never hides map, so map tab keeps last sidebar tab active
  if (tab !== "map") {
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.tab === tab);
    });
    document.querySelectorAll(".pane").forEach((pane) => {
      pane.classList.toggle("is-active", pane.id === `pane-${tab}`);
    });
  }
}

// =========================================================================
// Wire Event Listeners & Boot
// =========================================================================

function bindEvents() {
  // Desktop & Mobile Tabs
  document.querySelectorAll(".tab-btn, .mnav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Layer Switcher
  document.querySelectorAll(".layer-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyLayerMode(btn.dataset.layer));
  });

  // Category Chips
  document.getElementById("category-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cat]");
    if (!btn) return;
    ui.categoryFilter = btn.dataset.cat;
    document.querySelectorAll("#category-chips .pill").forEach((p) => {
      p.classList.toggle("is-active", p === btn);
    });
    renderPins();
    renderChecklist();
  });

  // Checklist status filter pills
  document.getElementById("status-filter-pills").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    ui.statusFilter = btn.dataset.filter;
    document.querySelectorAll("#status-filter-pills .pill").forEach((p) => {
      p.classList.toggle("is-active", p === btn);
    });
    renderChecklist();
  });

  document.getElementById("place-search").addEventListener("input", (e) => {
    ui.searchQuery = e.target.value;
    renderChecklist();
  });

  document.getElementById("species-search").addEventListener("input", (e) => {
    ui.speciesQuery = e.target.value;
    renderSpeciesBingo();
  });

  // Route selector
  document.getElementById("route-select-side").addEventListener("change", (e) => {
    state.activeRoute = e.target.value;
    state.metaUpdatedAt = Date.now();
    saveState(true);
    renderRouteOverlay();
  });

  document.getElementById("btn-route-clear").addEventListener("click", () => {
    state.activeRoute = "none";
    state.metaUpdatedAt = Date.now();
    saveState(true);
    renderRouteOverlay();
  });

  // Zoom / Fit / You Are Here / GPS
  document.getElementById("btn-zoom-in").addEventListener("click", () => {
    const r = svg.getBoundingClientRect();
    zoomAtClientPoint(0.76, r.left + r.width / 2, r.top + r.height / 2);
  });
  document.getElementById("btn-zoom-out").addEventListener("click", () => {
    const r = svg.getBoundingClientRect();
    zoomAtClientPoint(1.32, r.left + r.width / 2, r.top + r.height / 2);
  });
  document.getElementById("btn-fit").addEventListener("click", () => {
    setViewBox(
      ui.layer === "board" ? MAP_CONFIG.fullBoardViewBox : MAP_CONFIG.defaultViewBox
    );
  });
  document.getElementById("btn-you-here").addEventListener("click", () => {
    focusPlaceOnMap("you-are-here", 230);
    showToast("Jumped to the map board location (C1).");
  });
  document.getElementById("btn-gps").addEventListener("click", () => {
    if (!navigator.geolocation) {
      showToast("GPS not available on this device.");
      return;
    }
    showToast("Locating you…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const mapped = gpsToMap(pos.coords.latitude, pos.coords.longitude);
        ui.gpsDot = mapped;
        renderMarkers();
        if (mapped.inside) {
          setViewBox({ x: mapped.x - 130, y: mapped.y - 100, w: 260, h: 200 });
          showToast("Showing your live GPS position on the map!");
        } else {
          showToast("You appear to be outside Pretoria Zoo grounds right now.");
        }
      },
      () => {
        showToast("Location permission denied or unavailable.");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  });

  // Legend toggle
  document.getElementById("btn-legend").addEventListener("click", (e) => {
    const box = document.getElementById("map-legend-box");
    const willShow = box.hidden;
    box.hidden = !willShow;
    e.currentTarget.setAttribute("aria-expanded", String(willShow));
  });

  // Theme cycle: auto -> light -> dark -> auto
  document.getElementById("btn-theme").addEventListener("click", () => {
    const cur = localStorage.getItem(THEME_KEY) || "auto";
    const next = cur === "auto" ? "light" : cur === "light" ? "dark" : "auto";
    applyTheme(next);
    showToast(`Theme: ${next}`);
  });

  // Golf Cart Timer Buttons
  document.querySelectorAll("[data-timer-min]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mins = Number(btn.dataset.timerMin);
      timerEnd = Date.now() + mins * 60000;
      localStorage.setItem(TIMER_KEY, String(timerEnd));
      tickTimer();
      addMoment(`Started ${mins}-minute golf cart countdown`);
      showToast(`Cart timer set for ${mins} mins!`);
    });
  });
  document.getElementById("btn-timer-stop").addEventListener("click", () => {
    timerEnd = 0;
    localStorage.removeItem(TIMER_KEY);
    tickTimer();
  });

  // Moment Form & Quick Pills
  document.getElementById("moment-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("moment-input");
    if (!input.value.trim()) return;
    addMoment(input.value);
    input.value = "";
    showToast("Moment logged!");
  });

  document.querySelectorAll("[data-quick-moment]").forEach((btn) => {
    btn.addEventListener("click", () => {
      addMoment(btn.dataset.quickMoment);
      showToast("Moment logged!");
    });
  });

  // Share / Sync Dialog
  document.getElementById("btn-sync").addEventListener("click", () => {
    updateSyncUi();
    document.getElementById("share-dialog").showModal();
  });

  document.getElementById("btn-create-trip").addEventListener("click", () => {
    connectTripCode(generateTripCode());
  });

  document.getElementById("join-trip-form").addEventListener("submit", (e) => {
    e.preventDefault();
    connectTripCode(document.getElementById("join-code-input").value);
    document.getElementById("join-code-input").value = "";
  });

  document.getElementById("btn-copy-sync-url").addEventListener("click", async () => {
    const val = document.getElementById("sync-share-url").value;
    await copyText(val, "Trip link copied!");
  });

  document.getElementById("btn-native-share").addEventListener("click", async () => {
    const val = document.getElementById("sync-share-url").value;
    if (navigator.share) {
      try {
        await navigator.share({
          title: state.tripName,
          text: `Track our Pretoria Zoo day live with code ${ui.tripCode}:`,
          url: val,
        });
      } catch {
        // User canceled share sheet
      }
    } else {
      await copyText(val, "Trip link copied!");
    }
  });

  document.getElementById("btn-sync-now").addEventListener("click", () => {
    syncWithServer(true);
    showToast("Syncing with cloud…");
  });

  document.getElementById("btn-leave-sync").addEventListener("click", disconnectTripCode);

  document.getElementById("btn-copy-snapshot").addEventListener("click", async () => {
    const json = JSON.stringify(state);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    const encoded = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const url = `${window.location.origin}${window.location.pathname}#snap=${encoded}`;
    await copyText(url, "Snapshot link copied!");
  });

  // Recap Card Dialog
  document.getElementById("btn-recap").addEventListener("click", () => {
    drawRecapCard();
    document.getElementById("recap-dialog").showModal();
  });

  document.getElementById("btn-download-recap").addEventListener("click", () => {
    const canvas = document.getElementById("recap-canvas");
    const a = document.createElement("a");
    a.download = `pretoria-zoo-${state.tripDate || "recap"}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
  });

  document.getElementById("btn-copy-whatsapp").addEventListener("click", async () => {
    await copyText(buildWhatsAppSummary(), "WhatsApp summary copied!");
  });

  // Full Sign Photo Lightbox
  document.getElementById("btn-open-sign").addEventListener("click", () => {
    document.getElementById("sign-dialog").showModal();
  });

  // Info & Trip Controls
  document.getElementById("trip-name-input").addEventListener("input", (e) => {
    state.tripName = e.target.value.trim() || "Our Pretoria Zoo Day";
    state.metaUpdatedAt = Date.now();
    saveState(true);
    renderHeaderProgress();
  });

  document.getElementById("btn-export-json").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.download = `pretoria-zoo-trip-${state.tripDate}.json`;
    a.href = url;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  document.getElementById("btn-reset-day").addEventListener("click", () => {
    if (!window.confirm("Clear all check-ins, sightings, and moments for today?")) return;
    state = createDefaultState();
    state.metaUpdatedAt = Date.now();
    saveState(true);
    renderAllDynamic();
    showToast("Fresh day started!");
  });
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast("Copy failed — select and copy manually.");
  }
}

function init() {
  applyTheme(localStorage.getItem(THEME_KEY) || "auto");
  renderVectorLayer();
  renderGridLayer();
  renderStaticInfo();
  applyLayerMode("vector");
  bindEvents();
  renderAllDynamic();
  tickTimer();

  // Auto-join trip from URL ?trip=CODE or last used code
  const params = new URLSearchParams(window.location.search);
  const urlCode = params.get("trip");
  const savedCode = localStorage.getItem(TRIP_CODE_KEY);
  if (!ui.readOnlySnapshot && (urlCode || savedCode)) {
    connectTripCode(urlCode || savedCode);
  }

  // Register offline Service Worker
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

init();

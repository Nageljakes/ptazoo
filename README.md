# Pretoria Zoo — Interactive Day Tracker Map

An interactive, offline-ready mobile web app (PWA) for exploring and tracking a day at the **National Zoological Garden of South Africa (Pretoria Zoo)** on Boom Street.

**Live Website (GitHub Pages):** <https://nageljakes.github.io/ptazoo/>  
*(Live family sync API powered by Cloudflare Workers KV at <https://ptazoo.jaxtech.workers.dev>; Firebase Hosting mirror at <https://ptazoo-jaxtech.web.app>)*

## Features

- **4 Aligned Map Layers** calibrated 1:1 to the physical zoo map board (`1024×768`):
  - **Vector** — crisp sunlight-readable illustrated SVG map with Apies River, bridges, golf cart loop, pedestrian trails, cableway, and grid `A1–C4`.
  - **Hybrid** — overlays the original map sign photo beneath interactive vector paths and pins.
  - **Photo** — full sign photograph with interactive pins aligned right on top.
  - **Full Board** — inspect the complete physical board including header categories and the Key Species directory.
- **Pan, Pinch-Zoom, GPS Locate Me & "You Are Here" shortcut**.
- **Day Tracking Checklist** — tap any pin to mark visited (with timestamp), star Must-Sees, log sighting status tags, rate exhibits, write notes, and see nearest unvisited stops, toilets, and food.
- **Toggleable Route Overlays** — Classic Full Loop, Golf Cart Explorer, Stroller & Flat Loop, and 90m Top Highlights.
- **Key Species Bingo** — searchable checklist of 60+ species grouped by class with one-tap jump-to-map buttons.
- **Timeline & Golf Cart Return Timer** — chronological log of your day plus a persistent countdown timer with `< 15 min` return alert.
- **Day Recap Postcard & WhatsApp Summary** — generate and download a 1080×1350 PNG summary card plotted with your route.
- **Offline PWA + Live Family Group Sync** — saves automatically in `localStorage` and caches assets via `sw.js`. Share a `?trip=CODE` link to sync live across family phones via Cloudflare Workers KV, or send a zero-server `#snap=` read-only snapshot link.

## Local Preview & Deployment

```bash
# Syntax checks
node --check src/worker.mjs
node --check public/data.js
node --check public/app.js

# Local preview / deploy with Wrangler (optional)
npx wrangler dev
npx wrangler deploy
```

Built on **Cloudflare Workers** + **Static Assets** + **Workers KV**.

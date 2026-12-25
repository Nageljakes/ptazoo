/**
 * Tactile 3D Claymorphic SVG Icon & Sculpture Badges
 * Replaces generic flat 2D icons with soft-lit, glossy 3D claymorphic
 * badges featuring off-center radial subsurface lighting and specular highlights.
 */

const CLAY_PALETTES = {
  "big-cats": { hi: "#FED7AA", mid: "#F97316", lo: "#C2410C", glyph: "🦁" },
  "apes-primates": { hi: "#BBF7D0", mid: "#22C55E", lo: "#15803D", glyph: "🦍" },
  "large-mammals": { hi: "#FEF08A", mid: "#EAB308", lo: "#A16207", glyph: "🐘" },
  "aquarium-reptiles": { hi: "#BAE6FD", mid: "#0EA5E9", lo: "#0369A1", glyph: "🦈" },
  "birds-marine": { hi: "#A5F3FC", mid: "#06B6D4", lo: "#0E7490", glyph: "🐧" },
  "australia-farm": { hi: "#FDE68A", mid: "#F59E0B", lo: "#B45309", glyph: "🦘" },
  "venues": { hi: "#DDD6FE", mid: "#8B5CF6", lo: "#6D28D9", glyph: "🧭" },
  "food-picnic": { hi: "#FECDD3", mid: "#F43F5E", lo: "#BE123C", glyph: "🧺" },
  "facilities": { hi: "#E2E8F0", mid: "#64748B", lo: "#334155", glyph: "⛑️" },
  "amber": { hi: "#FDE68A", mid: "#F59E0B", lo: "#D97706", glyph: "✨" },
  "emerald": { hi: "#BBF7D0", mid: "#22C55E", lo: "#15803D", glyph: "✓" },
  "sky": { hi: "#BAE6FD", mid: "#38BDF8", lo: "#0284C7", glyph: "🛺" },
};

/**
 * Generates an inline 3D Claymorphic sculpted SVG tile with custom 3D inner vector art.
 */
export function renderClayBadgeSvg(kind = "amber", size = 44, customEmoji = null) {
  const p = CLAY_PALETTES[kind] || CLAY_PALETTES.amber;
  const uid = `cl-${kind}-${size}-${Math.random().toString(36).slice(2, 6)}`;
  const inner = customEmoji
    ? `<text x="24" y="30" text-anchor="middle" font-size="21">${customEmoji}</text>`
    : getSculptedInnerSvg(kind, uid);

  return `<svg class="clay-svg-badge" width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="${uid}-bg" cx="46%" cy="40%" r="64%" fx="28%" fy="20%">
        <stop offset="0%" stop-color="${p.hi}"/>
        <stop offset="48%" stop-color="${p.mid}"/>
        <stop offset="100%" stop-color="${p.lo}"/>
      </radialGradient>
      <radialGradient id="${uid}-cream" cx="42%" cy="34%" r="65%">
        <stop offset="0%" stop-color="#FFFFFF"/>
        <stop offset="65%" stop-color="#FFF7ED"/>
        <stop offset="100%" stop-color="#FED7AA"/>
      </radialGradient>
    </defs>
    <!-- Soft 3D Clay Pillow Base -->
    <rect x="3" y="4" width="42" height="41" rx="15" fill="url(#${uid}-bg)"/>
    <!-- Subsurface Top Specular Crescent -->
    <ellipse cx="18" cy="11" rx="11" ry="4" transform="rotate(-14 18 11)" fill="#FFFFFF" opacity="0.48"/>
    <!-- Inner Bottom Rim Bounce -->
    <rect x="4.5" y="5.5" width="39" height="38" rx="13.5" stroke="#FFFFFF" stroke-opacity="0.34" stroke-width="1.5"/>
    ${inner}
  </svg>`;
}

function getSculptedInnerSvg(kind, uid) {
  switch (kind) {
    case "big-cats":
      return `
        <circle cx="16" cy="18" r="5" fill="url(#${uid}-cream)"/>
        <circle cx="32" cy="18" r="5" fill="url(#${uid}-cream)"/>
        <rect x="13" y="16" width="22" height="19" rx="9.5" fill="url(#${uid}-cream)"/>
        <circle cx="19.5" cy="24" r="2" fill="#1C1C1E"/>
        <circle cx="28.5" cy="24" r="2" fill="#1C1C1E"/>
        <path d="M21.5 28 C21.5 26.5 26.5 26.5 26.5 28 C26.5 30 24 31.2 24 31.2 C24 31.2 21.5 30 21.5 28 Z" fill="#EA580C"/>
      `;
    case "apes-primates":
      return `
        <circle cx="13.5" cy="24" r="4.5" fill="url(#${uid}-cream)"/>
        <circle cx="34.5" cy="24" r="4.5" fill="url(#${uid}-cream)"/>
        <rect x="14" y="14" width="20" height="21" rx="10" fill="#334155"/>
        <ellipse cx="24" cy="27" rx="7.5" ry="5.8" fill="url(#${uid}-cream)"/>
        <circle cx="20.5" cy="21" r="1.8" fill="#FFFFFF"/>
        <circle cx="27.5" cy="21" r="1.8" fill="#FFFFFF"/>
      `;
    case "large-mammals":
      return `
        <ellipse cx="14" cy="24" rx="5.5" ry="7.5" fill="url(#${uid}-cream)" opacity="0.9"/>
        <ellipse cx="34" cy="24" rx="5.5" ry="7.5" fill="url(#${uid}-cream)" opacity="0.9"/>
        <circle cx="24" cy="23" r="9.5" fill="url(#${uid}-cream)"/>
        <path d="M24 25 C24 31 27 34 30 32" stroke="url(#${uid}-cream)" stroke-width="4.8" stroke-linecap="round"/>
        <circle cx="20.5" cy="21.5" r="1.8" fill="#1C1C1E"/>
        <circle cx="27.5" cy="21.5" r="1.8" fill="#1C1C1E"/>
      `;
    case "aquarium-reptiles":
      return `
        <path d="M11 25 C16 17 28 17 34 25 C28 33 16 33 11 25 Z" fill="url(#${uid}-cream)"/>
        <path d="M32 25 L39 19 L38 31 Z" fill="url(#${uid}-cream)"/>
        <path d="M22 19 L25 13 L28 20 Z" fill="url(#${uid}-cream)"/>
        <circle cx="17.5" cy="23.8" r="1.8" fill="#0369A1"/>
      `;
    case "birds-marine":
      return `
        <ellipse cx="24" cy="26" rx="9" ry="10.5" fill="#1E293B"/>
        <ellipse cx="24" cy="27.5" rx="5.8" ry="7.5" fill="url(#${uid}-cream)"/>
        <circle cx="21" cy="21" r="1.6" fill="#FFFFFF"/>
        <circle cx="27" cy="21" r="1.6" fill="#FFFFFF"/>
        <path d="M21.5 24 L26.5 24 L24 27.5 Z" fill="#F59E0B"/>
      `;
    case "australia-farm":
      return `
        <path d="M17 14 L20 22 L15 22 Z" fill="url(#${uid}-cream)"/>
        <path d="M31 14 L33 22 L28 22 Z" fill="url(#${uid}-cream)"/>
        <rect x="15" y="19" width="18" height="16" rx="8" fill="url(#${uid}-cream)"/>
        <circle cx="20.5" cy="25.5" r="1.8" fill="#1C1C1E"/>
        <circle cx="27.5" cy="25.5" r="1.8" fill="#1C1C1E"/>
        <circle cx="24" cy="29" r="2.2" fill="#B45309"/>
      `;
    case "food-picnic":
      return `
        <path d="M14 23 L34 23 L31 34 C30.5 35.5 29 36 27.5 36 L20.5 36 C19 36 17.5 35.5 17 34 Z" fill="url(#${uid}-cream)"/>
        <path d="M18 23 C18 15 30 15 30 23" stroke="url(#${uid}-cream)" stroke-width="3" stroke-linecap="round"/>
        <line x1="13" y1="23" x2="35" y2="23" stroke="#BE123C" stroke-width="2.5" stroke-linecap="round"/>
      `;
    case "facilities":
      return `
        <rect x="20.5" y="14" width="7" height="20" rx="3.5" fill="url(#${uid}-cream)"/>
        <rect x="14" y="20.5" width="20" height="7" rx="3.5" fill="url(#${uid}-cream)"/>
      `;
    case "sky":
      return `
        <rect x="13" y="17" width="22" height="14" rx="5" fill="url(#${uid}-cream)"/>
        <path d="M16 17 L18 12 L30 12 L32 17" stroke="url(#${uid}-cream)" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="18" cy="33" r="3.5" fill="#1E293B" stroke="#FFFFFF" stroke-width="1.5"/>
        <circle cx="30" cy="33" r="3.5" fill="#1E293B" stroke="#FFFFFF" stroke-width="1.5"/>
      `;
    case "emerald":
      return `
        <path d="M16.5 25 L21.8 30.2 L32 19" stroke="#FFFFFF" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
      `;
    case "venues":
    default:
      return `
        <circle cx="24" cy="24" r="10.5" fill="url(#${uid}-cream)"/>
        <path d="M27.8 20.2 L25.6 25.6 L20.2 27.8 L22.4 22.4 Z" fill="#EA580C"/>
        <circle cx="24" cy="24" r="1.8" fill="#FFFFFF"/>
      `;
  }
}

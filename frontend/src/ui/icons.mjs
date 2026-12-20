// Lightweight, crisp inline SVG icon primitives (zero external dependencies, no emoji clutter).
const PATHS = {
  home: `<path d="M3 10.5L12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/>`,
  book: `<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22z"/><path d="M4 5.5V20"/>`,
  flame: `<path d="M12 3c.5 3.2-2.5 5-2.5 8a3.5 3.5 0 0 0 7 0c0-2-1.2-3.5-2-4.5.3 1.4-.4 2.4-1.5 2.8.8-2 .4-4.6-1-6.3z"/><path d="M6.5 13.5a5.5 5.5 0 1 0 11 0c0-2.5-1.5-4.8-3.2-6.5"/>`,
  twin: `<circle cx="9" cy="8" r="3"/><circle cx="16.5" cy="9" r="2.5"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M14.5 19a4.5 4.5 0 0 1 6-4.2"/>`,
  help: `<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2-2.3 3.4"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>`,
  search: `<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/>`,
  heart: `<path d="M12 20s-7-4.5-9-8.8A5.2 5.2 0 0 1 12 6.5a5.2 5.2 0 0 1 9 4.7C19 15.5 12 20 12 20z"/>`,
  heartFilled: `<path fill="currentColor" d="M12 20s-7-4.5-9-8.8A5.2 5.2 0 0 1 12 6.5a5.2 5.2 0 0 1 9 4.7C19 15.5 12 20 12 20z"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  play: `<polygon points="7,5 19,12 7,19" fill="currentColor" stroke="none"/>`,
  video: `<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>`,
  check: `<path d="M5 12.5l4.2 4.2L19 7"/>`,
  sparkles: `<path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>`,
  user: `<circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/>`,
  bookmark: `<path d="M6 4h12v16l-6-4-6 4z"/>`,
  timer: `<path d="M10 2h4"/><path d="M12 14l3-3"/><circle cx="12" cy="14" r="7"/>`,
  swap: `<path d="M7 7h11l-3-3"/><path d="M17 17H6l3 3"/>`
};

export function iconSvg(name, size = 18, extraClass = "") {
  const path = PATHS[name] || PATHS.sparkles;
  return `<svg class="ui-icon ${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

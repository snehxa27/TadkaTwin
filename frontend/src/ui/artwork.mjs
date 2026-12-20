import { esc } from "./dom.mjs";

// Bespoke warm Indian editorial SVG illustrations (zero external hotlinks, crisp offline & retina).
export function heroKitchenSvg() {
  return `
    <svg viewBox="0 0 460 320" role="img" aria-label="Warm Indian family kitchen illustration with brass masala dabba, steaming kadhai, and herbs">
      <defs>
        <linearGradient id="bgWarm" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#FDF5E8"/>
          <stop offset="100%" stop-color="#F1DCC2"/>
        </linearGradient>
        <linearGradient id="brass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#E7B35A"/>
          <stop offset="100%" stop-color="#B97B27"/>
        </linearGradient>
      </defs>
      <rect width="460" height="320" rx="22" fill="url(#bgWarm)"/>
      <path d="M55 280 V125 C55 62 115 26 230 26 C345 26 405 62 405 125 V280 Z" fill="#FFFDF9" stroke="#E5D3BE" stroke-width="2"/>
      <path d="M130 175 C130 235 170 258 230 258 C290 258 330 235 330 175 Z" fill="#3B2921"/>
      <ellipse cx="230" cy="175" rx="100" ry="22" fill="#5A3E31"/>
      <ellipse cx="230" cy="177" rx="88" ry="16" fill="#D97724"/>
      <ellipse cx="230" cy="179" rx="76" ry="12" fill="#E89B3C"/>
      <circle cx="195" cy="177" r="4" fill="#B84A2E"/>
      <circle cx="245" cy="181" r="3.5" fill="#B84A2E"/>
      <ellipse cx="218" cy="175" rx="9" ry="4" transform="rotate(-18 218 175)" fill="#496A4D"/>
      <ellipse cx="262" cy="176" rx="8" ry="3.5" transform="rotate(20 262 176)" fill="#496A4D"/>
      <path d="M126 175 C106 168 106 192 128 190" fill="none" stroke="#3B2921" stroke-width="6" stroke-linecap="round"/>
      <path d="M334 175 C354 168 354 192 332 190" fill="none" stroke="#3B2921" stroke-width="6" stroke-linecap="round"/>
      <path d="M190 142 C182 122 204 108 194 86" fill="none" stroke="#C98A5B" stroke-width="3" stroke-linecap="round" opacity="0.65"/>
      <path d="M230 136 C220 112 246 98 234 72" fill="none" stroke="#B84A2E" stroke-width="3.2" stroke-linecap="round" opacity="0.7"/>
      <path d="M270 142 C264 122 284 110 274 88" fill="none" stroke="#C98A5B" stroke-width="3" stroke-linecap="round" opacity="0.65"/>
      <circle cx="96" cy="242" r="36" fill="url(#brass)" stroke="#9A641D" stroke-width="2"/>
      <circle cx="96" cy="242" r="10" fill="#D97724"/>
      <circle cx="80" cy="230" r="8" fill="#B84A2E"/>
      <circle cx="112" cy="230" r="8" fill="#496A4D"/>
      <circle cx="80" cy="254" r="8" fill="#E6B422"/>
      <circle cx="112" cy="254" r="8" fill="#7D4927"/>
      <path d="M342 232 C342 260 358 272 378 272 C398 272 414 260 414 232 Z" fill="#D8CFC4" stroke="#9C8D7E" stroke-width="2"/>
      <ellipse cx="378" cy="232" rx="36" ry="8" fill="#EFE8DE" stroke="#9C8D7E" stroke-width="1.5"/>
      <ellipse cx="378" cy="233" rx="28" ry="5" fill="#F2C14E"/>
      <rect x="135" y="280" width="190" height="24" rx="12" fill="#241712"/>
      <text x="230" y="296" text-anchor="middle" fill="#FAF5EC" font-size="11" font-family="Georgia, serif">Sensory Cues • Family Andaaz</text>
    </svg>
  `;
}

export function dishArtworkSvg(dishType = "curry", title = "") {
  const lower = `${dishType} ${title}`.toLowerCase();
  if (lower.includes("poha")) {
    return `
      <svg viewBox="0 0 360 180" role="img" aria-label="Kanda Poha brass plate illustration">
        <rect width="360" height="180" fill="#F9F0E3"/>
        <circle cx="310" cy="24" r="56" fill="#F3E2CA" opacity="0.55"/>
        <ellipse cx="180" cy="100" rx="116" ry="52" fill="#CFA15A"/>
        <ellipse cx="180" cy="96" rx="100" ry="44" fill="#F4C95D"/>
        <ellipse cx="180" cy="94" rx="86" ry="34" fill="#FAE087"/>
        <circle cx="145" cy="90" r="6" fill="#9E5629"/><circle cx="205" cy="100" r="6" fill="#9E5629"/>
        <circle cx="172" cy="80" r="5" fill="#9E5629"/><circle cx="222" cy="86" r="5.5" fill="#9E5629"/>
        <circle cx="158" cy="106" r="4.5" fill="#8C4820"/>
        <ellipse cx="164" cy="98" rx="11" ry="4.2" transform="rotate(-20 164 98)" fill="#496A4D"/>
        <ellipse cx="196" cy="85" rx="10" ry="4" transform="rotate(24 196 85)" fill="#496A4D"/>
        <path d="M244 108 A20 20 0 0 1 272 92 L258 112 Z" fill="#F4D35E" stroke="#C89B2B" stroke-width="2"/>
        <text x="18" y="26" fill="#6B5449" font-size="11" font-family="Georgia, serif">Maharashtrian Breakfast</text>
      </svg>
    `;
  }
  if (lower.includes("bhakri") || lower.includes("bread") || lower.includes("roti") || lower.includes("thalipeeth")) {
    return `
      <svg viewBox="0 0 360 180" role="img" aria-label="Jowar Bhakri on iron tawa illustration">
        <rect width="360" height="180" fill="#F5EBDC"/>
        <circle cx="52" cy="158" r="54" fill="#EBD8BE" opacity="0.6"/>
        <ellipse cx="180" cy="102" rx="110" ry="50" fill="#35261F"/>
        <ellipse cx="180" cy="98" rx="90" ry="40" fill="#E7D4B8" stroke="#C7A77F" stroke-width="2"/>
        <ellipse cx="155" cy="92" rx="15" ry="7.5" fill="#A67449" opacity="0.55"/>
        <ellipse cx="206" cy="103" rx="17" ry="8" fill="#9A6238" opacity="0.5"/>
        <ellipse cx="184" cy="82" rx="11" ry="5" fill="#8C532C" opacity="0.45"/>
        <circle cx="288" cy="128" r="22" fill="#496A4D" opacity="0.9"/>
        <circle cx="288" cy="128" r="14" fill="#6D8C5E"/>
        <text x="18" y="26" fill="#6B5449" font-size="11" font-family="Georgia, serif">Iron Tawa Craft</text>
      </svg>
    `;
  }
  if (lower.includes("chutney") || lower.includes("thecha") || lower.includes("momo")) {
    return `
      <svg viewBox="0 0 360 180" role="img" aria-label="Freshly pounded spicy chutney bowl illustration">
        <rect width="360" height="180" fill="#FAF0E6"/>
        <circle cx="300" cy="36" r="46" fill="#F5DFC7" opacity="0.7"/>
        <ellipse cx="180" cy="106" rx="92" ry="44" fill="#593E33"/>
        <ellipse cx="180" cy="100" rx="80" ry="35" fill="#C4452B"/>
        <ellipse cx="180" cy="99" rx="66" ry="26" fill="#D95738"/>
        <circle cx="156" cy="96" r="4" fill="#F8E7D2"/><circle cx="194" cy="104" r="3.5" fill="#F8E7D2"/>
        <circle cx="208" cy="92" r="3" fill="#496A4D"/><circle cx="172" cy="105" r="3" fill="#496A4D"/>
        <text x="18" y="26" fill="#6B5449" font-size="11" font-family="Georgia, serif">Stone-Pounded &amp; Spiced</text>
      </svg>
    `;
  }
  if (lower.includes("sweet") || lower.includes("modak") || lower.includes("puran") || lower.includes("sheera")) {
    return `
      <svg viewBox="0 0 360 180" role="img" aria-label="Festive Maharashtrian sweet illustration">
        <rect width="360" height="180" fill="#FBF2E3"/>
        <ellipse cx="180" cy="126" rx="108" ry="30" fill="#C99A51"/>
        <path d="M126 122 C126 84 156 64 180 46 C204 64 234 84 234 122 Z" fill="#F7EBD7" stroke="#D9C19E" stroke-width="2"/>
        <path d="M180 46 C172 80 166 102 162 122 M180 46 C188 80 194 102 198 122 M180 46 V122" stroke="#E0C8A4" stroke-width="1.8" fill="none"/>
        <circle cx="180" cy="60" r="4" fill="#D97724"/>
        <text x="18" y="26" fill="#6B5449" font-size="11" font-family="Georgia, serif">Festive Heritage Sweet</text>
      </svg>
    `;
  }
  if (lower.includes("dal") || lower.includes("varan") || lower.includes("amti") || lower.includes("solkadhi")) {
    return `
      <svg viewBox="0 0 360 180" role="img" aria-label="Tempered Varan and Dal brass katori illustration">
        <rect width="360" height="180" fill="#F9EFE1"/>
        <ellipse cx="180" cy="104" rx="98" ry="46" fill="#B57E38"/>
        <ellipse cx="180" cy="98" rx="84" ry="36" fill="#E6A93B"/>
        <ellipse cx="180" cy="98" rx="70" ry="27" fill="#F0BD52"/>
        <path d="M150 96 Q180 84 210 96" fill="none" stroke="#B84A2E" stroke-width="3.5" stroke-linecap="round"/>
        <ellipse cx="168" cy="102" rx="9" ry="3.8" transform="rotate(-14 168 102)" fill="#496A4D"/>
        <ellipse cx="198" cy="90" rx="8" ry="3.4" transform="rotate(20 198 90)" fill="#496A4D"/>
        <text x="18" y="26" fill="#6B5449" font-size="11" font-family="Georgia, serif">Comforting Tempered Dal</text>
      </svg>
    `;
  }
  if (lower.includes("sabzi") || lower.includes("bhaji") || lower.includes("bharli")) {
    return `
      <svg viewBox="0 0 360 180" role="img" aria-label="Home-style spiced sabzi illustration">
        <rect width="360" height="180" fill="#F4EFE3"/>
        <ellipse cx="180" cy="104" rx="98" ry="46" fill="#47352B"/>
        <ellipse cx="180" cy="98" rx="84" ry="37" fill="#5D7D54"/>
        <circle cx="154" cy="94" r="14" fill="#769969"/><circle cx="198" cy="92" r="15" fill="#496A4D"/>
        <circle cx="176" cy="108" r="13" fill="#B84A2E" opacity="0.78"/>
        <circle cx="212" cy="106" r="11" fill="#D97724" opacity="0.82"/>
        <text x="18" y="26" fill="#6B5449" font-size="11" font-family="Georgia, serif">Seasonal Home Sabzi</text>
      </svg>
    `;
  }
  return `
    <svg viewBox="0 0 360 180" role="img" aria-label="Steaming Indian curry handi illustration">
      <rect width="360" height="180" fill="#F8EDE0"/>
      <circle cx="308" cy="28" r="52" fill="#F1DFCA" opacity="0.6"/>
      <ellipse cx="180" cy="104" rx="100" ry="46" fill="#A84A2F"/>
      <ellipse cx="180" cy="98" rx="86" ry="38" fill="#D97724"/>
      <ellipse cx="180" cy="98" rx="72" ry="30" fill="#E69B3A"/>
      <path d="M148 96 Q180 84 212 96" fill="none" stroke="#B84A2E" stroke-width="4" stroke-linecap="round"/>
      <ellipse cx="165" cy="102" rx="9.5" ry="4" transform="rotate(-15 165 102)" fill="#496A4D"/>
      <ellipse cx="202" cy="90" rx="8.5" ry="3.5" transform="rotate(20 202 90)" fill="#496A4D"/>
      <circle cx="185" cy="106" r="3" fill="#FFF7EB"/><circle cx="152" cy="90" r="2.5" fill="#FFF7EB"/>
      <text x="18" y="26" fill="#6B5449" font-size="11" font-family="Georgia, serif">Slow-Simmered Kitchen</text>
    </svg>
  `;
}

// Resolves matching high-res local dish photographs when available; never substitutes unrelated dishes.
export function resolveDishPhotoUrl(dishType = "", title = "") {
  const lower = `${dishType} ${title}`.toLowerCase();
  if (lower.includes("poha")) return "./assets/dishes/kanda-poha.jpg";
  if (lower.includes("pithla")) return "./assets/dishes/maharashtrian-pithla.jpg";
  if (lower.includes("bhakri")) return "./assets/dishes/jowar-bhakri.jpg";
  return "";
}

export function heroKitchenVisual() {
  const fallback = heroKitchenSvg();
  return `
    <div class="dish-photo-wrap hero-photo-wrap">
      <img
        src="./assets/dishes/kitchen-hero.jpg"
        alt="Seasoned cast-iron kadhai simmering Maharashtrian fodni beside an antique brass masala dabba on dark charcoal stone"
        loading="eager"
        decoding="async"
        onerror="this.parentElement.classList.add('img-fallback')"
      />
      <div class="dish-photo-fallback" aria-hidden="true">${fallback}</div>
    </div>
  `;
}

// Renders an actual dish photograph when available, with automatic fallback to bespoke dish artwork.
export function renderDishVisual({ imageUrl, dishType, title, alt } = {}) {
  const fallback = dishArtworkSvg(dishType, title);
  const src = String(imageUrl || "").trim() || resolveDishPhotoUrl(dishType, title);
  if (!src) return fallback;
  return `
    <div class="dish-photo-wrap">
      <img
        src="${esc(src)}"
        alt="${esc(alt || title || "Dish photo")}"
        loading="lazy"
        decoding="async"
        onerror="this.parentElement.classList.add('img-fallback')"
      />
      <div class="dish-photo-fallback" aria-hidden="true">${fallback}</div>
    </div>
  `;
}

# Andaaz Se — Frontend Architecture

## Technology Choice & Rationale

Built with **Zero-Dependency Native Web Standards** (HTML5 + CSS3 Custom Properties + native Browser ES Modules + Node.js static server):
- **Zero `npm install` or bundler complexity:** Runs immediately offline and in constrained memory environments (tested on 8 GB Apple M1).
- **Zero paid APIs or third-party trackers:** 100% free, open web platform primitives (`fetch`, `URLSearchParams`, `<dialog>`, CSS Grid/Flex, `conic-gradient`, inline SVG artwork).
- **Drop-in static hosting ready:** `frontend/` can be served locally via `npm run frontend:start` or hosted on any static host (S3/CloudFront/Firebase/Netlify) by updating `/config.js`.

---

## Directory Structure

```text
frontend/
├── index.html                  # Semantic app shell, Demo Mode banner, single 5-section nav + profile slot, dialog & toast hosts
├── styles.css                  # Editorial warm Indian design tokens, profile dropdown, hub sub-nav, tablet/mobile rules & overflow guards
├── server.mjs                  # Zero-dep dev/preview HTTP server with runtime /config.js injection & traversal guard
├── .env.example                # Public frontend API URL configuration (zero secrets)
├── src/
│   ├── main.mjs                # Hash router (20 routes / 17 screens mapped to 5 nav sections + profile menu), JWT guards & chrome state
│   ├── config.mjs              # Local / AWS API Gateway / Demo Mode runtime config persisted in localStorage
│   ├── api/
│   │   └── client.mjs          # Typed API client for all backend endpoints + automatic 401 refresh + ApiError
│   ├── state/
│   │   ├── store.mjs           # Reactive store (auth JWTs, cook profile, backend mode, health)
│   │   └── demoData.mjs        # Maharashtrian sample dataset (strictly isolated to explicit Demo Mode)
│   ├── ui/
│   │   ├── dom.mjs             # XSS-safe esc(), badges, loading/empty/error UI, and grouped hub sub-nav bars
│   │   └── artwork.mjs         # Bespoke warm terracotta/saffron SVG illustrations
│   └── views/
│       ├── landing.mjs         # Landing Page
│       ├── auth.mjs            # Sign Up / Login + Cook Onboarding (Profile Menu)
│       ├── dashboard.mjs       # Minimal Home (Welcome, Start Cooking, Active Session, Twin Summary, Recent Recipes)
│       ├── recipes.mjs         # My Recipes (Library + Detail + Create/Edit)
│       ├── sessions.mjs        # Cook Now (Sessions + Workspace + Stage Tracker + Evidence Timeline)
│       ├── media.mjs           # Cook Now (Image/Video Upload Prep, Binary Upload & Gallery)
│       ├── dadi.mjs            # Kitchen Help (Dadi Dictionary Search, Lookup & Contributions)
│       ├── gestures.mjs        # Cooking Twin (Gesture-to-Quantity Converter with Uncertainty Range Bar)
│       ├── dna.mjs             # Cooking Twin (Cooking DNA Profile & Personal Gesture Calibration)
│       ├── twin.mjs            # Cooking Twin (Flagship Reference Patterns & Cross-Cook Compare)
│       ├── rescue.mjs          # Kitchen Help (Recipe Rescue Emergency Console)
│       └── settings.mjs        # Profile Menu (Profile & Local/AWS Backend Switcher)
└── test/
    ├── frontend.test.mjs       # Navigation, Mission 8 5-section/minimal-Home regressions, API integration, UX/security & render tests
    └── fullstack-journeys.test.mjs # End-to-end Journeys A-D, JWT auto-refresh, S3 SigV4 flow & dual-server tests
```

---

## Navigation Information Architecture (Mission 8)

All 17 screens are organized under **5 primary navigation sections** (desktop topbar + matching mobile bottom bar) plus a compact **Profile Menu** in the top-right corner — eliminating the previous duplicate topbar + sidebar + mobile drawer chrome:

1. **Home** (`#/home`) — Welcome message, `Start Cooking` CTA, Active Cooking Session, short Cooking Twin summary, Recent Recipes.
2. **My Recipes** (`#/recipes`) — Family recipe library, detail view, serving scaler, create/edit.
3. **Cook Now** (`#/sessions`) — Grouped via `.section-subnav`: Cooking Sessions, Session Workspace, Stage Tracker, Evidence Timeline, and Media Uploads (`#/media`).
4. **Cooking Twin** (`#/twin`) — Grouped via `.section-subnav`: Personal Cooking Twin, Cooking DNA (`#/cooking-dna`), and Gesture-to-Quantity (`#/gestures`).
5. **Kitchen Help** (`#/help`, `#/rescue`) — Grouped via `.section-subnav`: Recipe Rescue and Dadi Dictionary (`#/dadi-dictionary`).
- **Profile Menu** (`#profile-slot` `<details class="profile-menu">`) — `Profile & Settings` (`#/settings`), `Cook Onboarding` (`#/onboarding`), and `Sign Out`.

---

## Data Flow & Security Model

```mermaid
flowchart LR
    View["View Module (frontend/src/views/*)"] -->|Live Mode| Client["API Client (src/api/client.mjs)"]
    View -->|Explicit Demo Mode| Demo["Local Demo State (demoData.mjs)"]
    Client -->|Bearer JWT + Auto-Refresh| Backend{"Configured Backend\n(Local :3000 or AWS API GW)"}
    Client -->|Direct Signed PUT| Storage["S3 andaazse7319 / Local Media"]
    Server["frontend/server.mjs"] -->|Injects public URLs| Config["/config.js"]
```

- **Strict XSS Protection:** Every user/API string interpolated into templates passes through `esc()` in `frontend/src/ui/dom.mjs`.
- **JWT Lifecycle:** Access and refresh tokens are persisted in `localStorage` under `andaazse.auth.v1`; on `401`, `api/client.mjs` performs a single deduplicated `POST /auth/refresh` retry and signs out cleanly if refresh fails.
- **Private Route Protection:** `main.mjs` checks `route.auth && !store.isAuthenticated()` before rendering any protected view, redirecting unauthenticated live-mode visitors to the Sign In screen.
- **Environment Switching Without Secrets:** `frontend/server.mjs` injects only public URLs (`DEFAULT_BACKEND_MODE`, `LOCAL_API_BASE_URL`, `AWS_API_BASE_URL`) into `/config.js`; `JWT_SECRET` and AWS credentials never touch the frontend.
- **Static Server Hardening:** Blocks `..` / `%2e%2e` path traversal, hidden dotfiles (`.env*`), and `test/` files with `403 Forbidden`, and sends `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`.

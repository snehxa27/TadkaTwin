# Andaaz Se — Full Website QA Report (Mission 12)

**Date:** 2026-12-19  
**Tested Against:** Live Local Frontend (`http://127.0.0.1:5173`) + Live Local Backend (`http://127.0.0.1:3000`)  
**Browser Engine:** Real Headless Google Chrome (`--headless=new` over Chrome DevTools Protocol) at Desktop (`1440×900`), Tablet (`820×1180`), and Mobile (`390×844`) viewports  
**AWS Policy Respected:** Zero AWS deployments, IAM changes, resource mutations, or paid charges were executed.

---

## Executive Summary

| Suite | Result | Details |
|---|---|---|
| **Real Chrome Live QA (Mission 12)** | **36 / 36 PASSED (0 failed)** | 0 console errors, 0 uncaught JS exceptions, 0 network failures, 0 HTTP 4xx/5xx responses |
| **Automated Repo Tests (`npm test`)** | **46 / 46 PASSED (0 failed)** | 33 backend/security/E2E/intelligence + 7 frontend/Mission 8/10 + 6 full-stack journeys |
| **Real Bugs Caught & Fixed During QA** | **7 genuine bugs fixed** | Verified on re-run and visually confirmed in refreshed desktop & mobile screenshots |

---

## 1. Features Tested & Exact Results (Every Item Verified Live)

### A. Navigation, Shell & Responsive Layouts
| Check | Mode / Viewport | Result | Observed Evidence |
|---|---|---|---|
| Landing Page (`#/`) | Desktop `1440×900` | **PASS** | `scrollWidth=1440/1440`, 4 SVGs, 0 broken images, 0 nav overlaps |
| Single 5-section Primary Nav | Desktop + Mobile | **PASS** | Exact 5 items: `Home`, `My Recipes`, `Cook Now`, `Cooking Twin`, `Kitchen Help` |
| Compact Profile Menu | Authenticated | **PASS** | Contains `Profile & Settings`, `Cook Onboarding`, `Sign Out` |
| Mobile Responsive (`390×844`) | 6 pages (`#/home`, `#/recipes`, `#/sessions`, `#/media/video`, `#/twin`, `#/help`) | **PASS** | All 6 pages `scrollWidth <= 390`, desktop top nav hidden, 5-item bottom nav visible |
| Tablet Responsive (`820×1180`) | `#/twin` | **PASS** | `scrollWidth=820/820`, zero horizontal overflow |

### B. Demo Mode (Isolated — Zero Network Calls, Zero Fake Uploads)
| Check | Result | Observed Evidence |
|---|---|---|
| Enter Demo Mode via `Explore Demo Kitchen` | **PASS** | Lands on `#/home`, top `#demo-banner` visible |
| Minimal Home content in Demo Mode | **PASS** | Welcome, `Start Cooking`, Active Cooking Session, Cooking Twin summary, Recent Recipes |
| All 5 Sections reachable in Demo Mode | **PASS** | `#/recipes`, `#/sessions`, `#/twin`, `#/cooking-dna`, `#/gestures`, `#/help`, `#/dadi-dictionary` |
| Video selection & honest no-upload behavior (`#/media/video`) | **PASS** | Attached real `7.95 MB` `.mp4`; showed size `7.95 MB`; on submit displayed `Demo Mode — No Upload Performed` (never claimed upload succeeded) |
| Sign Out from Demo Mode | **PASS** | Exits Demo Mode cleanly; `#demo-banner` hidden |

### C. Local Backend Mode (`http://127.0.0.1:3000`) — Auth, CRUD, Intelligence & Persistence
| Check | Result | Observed Evidence |
|---|---|---|
| Settings → `Test Live /health` | **PASS** | Green `Connected!` banner (`storageBackend: local`, `AndaazSeData (pk/sk)`, `andaazse7319`) |
| Register + Onboarding (`#/auth` → `#/onboarding` → `#/home`) | **PASS** | Registered fresh cook account, saved profile & DNA preferences, landed on `#/home` |
| Recipe Create & Detail (`#/recipes/new` → `#/recipes/:id`) | **PASS** | Created `QA Kanda Poha` with ingredient, family measurement (`2 heaped steel vati`), and stage |
| Recipe Serving Scaler | **PASS** | Scaled `2 → 6 servings` cleanly |
| Recipe Edit + **Full Page Reload Persistence** | **PASS** | Updated title to `QA Kanda Poha Updated`; persisted across real `Page.reload()` |
| Recipe Delete | **PASS** | Created `QA Disposable Recipe`, deleted it, verified removed from `#/recipes` |
| Cooking Session Creation (`#/sessions`) | **PASS** | Started live session linked to `QA Kanda Poha Updated` |
| Stage Tracker + Cue Confirm + Stage Recognition (`#/sessions/:id/stages`) | **PASS** | Confirmed `mustard_splutter` cue, completed stage (`100% complete`), recognized `tempering` |
| Evidence Timeline (`#/sessions/:id/timeline`) | **PASS** | Added `speech_transcript` (`user_entered` provenance) and verified timeline display |
| **Real 7.95 MB Video Upload & Retrieval (`#/media/video`)** | **PASS** | Attached user's real `8,336,205`-byte `.mp4` clip; saw `Video Analysis Unavailable` notice, `7.95 MB` summary, XHR `PUT` to local signed storage, `Upload succeeded`, verified signed download link (`/media/local-download/...`), and deleted cleanly |
| Session Completion & DNA Update | **PASS** | Completed session and saw `Session completed!` |
| Personal Cooking Twin (`#/twin`) | **PASS** | Saved Reference Pattern (`Sneha Aaji`), compared second session, rendered Alignment Ring (`55/100`), 40/40/20 bars, and guidance |
| Cooking DNA (`#/cooking-dna`) | **PASS** | Recomputed DNA and saved personal gesture calibration (`0.95x`) |
| Gesture-to-Quantity (`#/gestures`) | **PASS** | Estimated `2 mutthi poha` with uncertainty range and `Manual Entry (Not Visually Detected)` honesty badge |
| Kitchen Help — Recipe Rescue (`#/help`) | **PASS** | Diagnosed `too_salty` on `curry` with `Why this helps` and limitations |
| Kitchen Help — Dadi Dictionary (`#/dadi-dictionary`) | **PASS** | Looked up `fodni` (`Tadka`), added custom family term `QA Chimut`, verified visible immediately, and deleted it |
| Logout, Protected Route Redirect & Re-Login Persistence | **PASS** | Signed out via Profile Menu, confirmed `#/twin` redirected to `#/auth`, logged back in, returned to `#/twin`, and verified `QA Kanda Poha Updated` still persisted |
| Browser Console & Network Health | **PASS** | `consoleErrors: 0`, `pageExceptions: 0`, `networkFailures: 0`, `httpErrors: 0` |

---

## 2. Genuine Bugs Found During Real Testing & Fixes Applied

| # | Severity | Bug Found During Real Testing | Root Cause | Fix Applied & Verified |
|---|---|---|---|---|
| 1 | **Critical** | Demo Mode brown top banner stayed visible even on Landing Page and Live Local Backend | `.demo-banner { display: flex }` in CSS overrode HTML's native `[hidden]` attribute | Added `[hidden] { display: none !important; }` in [frontend/styles.css](file:///Users/sneha/Desktop/andaaz-se-api/frontend/styles.css) |
| 2 | **High** | Upload progress bar (`Preparing signed upload URL... 0%`) was visibly stuck inside the Upload Cooking Video form before any upload started | Same CSS `[hidden]` override from `.field { display: flex }` | Fixed by the same `[hidden] { display: none !important; }` rule; visually confirmed clean in `04-upload-video-desktop.png` |
| 3 | **High** | Real `.mp4` video clip (`7.95 MB`) was rejected when browser/OS reported `application/octet-stream` | `resolveMediaMimeType()` only fell back to file extension when `file.type` was empty `""` | Updated [frontend/src/views/media.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/views/media.mjs) to infer MIME from extension on both `""` and `"application/octet-stream"` |
| 4 | **Medium** | `GET /media` list showed `med_...` IDs instead of real filenames | `USER_MEDIA_INDEX` in [src/modules/media.mjs](file:///Users/sneha/Desktop/andaaz-se-api/src/modules/media.mjs) omitted `fileName` | Added `fileName: record.fileName` to index writes and rebuilt `dist/andaaz-se-api.zip` |
| 5 | **Medium** | Adding a new custom term in Dadi Dictionary after running a search hid the new term under the stale search filter | `#dadi-create-form` submit handler reloaded with old `query`/`category` still set | Cleared `query`, `category`, and `lookupResult` on term creation in [frontend/src/views/dadi.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/views/dadi.mjs) |
| 6 | **Low (UX)** | Multiple back-to-back toasts stacked 5–6 tall, overlapping cards and the Cooking Twin gauge | `showToast()` appended indefinitely with no cap and intercepted pointer events | Capped visible toasts to max 2 in [frontend/src/ui/dom.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/ui/dom.mjs) and added `pointer-events: none` to `.toast-region` |
| 7 | **Low (Layout / 404)** | `Apply Filters` / `Reset` buttons stacked vertically centered in Recipe Library; `GET /favicon.ico` logged HTTP `404` | `.field { flex-direction: column }` overrode `.row`; no favicon declared | Added `.field.row { flex-direction: row }` in [frontend/styles.css](file:///Users/sneha/Desktop/andaaz-se-api/frontend/styles.css) and inline SVG `"अ"` `<link rel="icon">` in [frontend/index.html](file:///Users/sneha/Desktop/andaaz-se-api/frontend/index.html) |

---

## 3. Screenshots Captured (Real Chrome Renders After All Fixes)

All screenshots were captured directly from the live running app (`http://127.0.0.1:5173`) and visually inspected:

- **Landing Page (Desktop 1440px):** [01-landing-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/01-landing-desktop.png)
- **Minimal Home Dashboard (Desktop 1440px, Live Local Backend):** [02-home-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/02-home-desktop.png)
- **My Recipes Library (Desktop 1440px):** [03-recipes-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/03-recipes-desktop.png)
- **Cook Now — Upload Cooking Video (Desktop 1440px, Real 7.95 MB Upload Confirmed):** [04-upload-video-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/04-upload-video-desktop.png)
- **Personal Cooking Twin Comparison (Desktop 1440px):** [05-cooking-twin-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/05-cooking-twin-desktop.png)
- **Kitchen Help — Recipe Rescue (Desktop 1440px):** [06-kitchen-help-desktop.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/06-kitchen-help-desktop.png)
- **Mobile Home (`390×844`):** [07-home-mobile.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/07-home-mobile.png)
- **Mobile Upload Cooking Video (`390×844`):** [08-upload-video-mobile.png](file:///Users/sneha/Desktop/andaaz-se-api/qa-screenshots/08-upload-video-mobile.png)

---

## 4. Remaining Limitations (Honest Scope)

1. **AWS Live Backend Not Yet Deployed:** `https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com` (`andaaz-se-http-api`) is still running the 1 KB starter Lambda stub with no CORS preflight and only 4 routes (awaiting your approval; see [AWS_CONNECTION_DIAGNOSIS.md](file:///Users/sneha/Desktop/andaaz-se-api/AWS_CONNECTION_DIAGNOSIS.md)).
2. **S3 Direct Browser Uploads Not Yet Active on AWS:** Local signed storage works end-to-end (`7.95 MB` verified); direct browser `PUT` to S3 `andaazse7319` requires deploying `dist/andaaz-se-api.zip` and applying the S3 CORS rule documented in [AWS_DEPLOYMENT.md](file:///Users/sneha/Desktop/andaaz-se-api/AWS_DEPLOYMENT.md).
3. **Automated Video Analysis Unavailable:** Uploaded videos are stored safely and downloadable, but computer-vision / automated video analysis models are not implemented yet and the UI clearly labels this.
4. **Already-Running Local Backend Process:** If your existing `npm start` process on port `:3000` was started before this QA session, restart `npm run dev:all` once so the `GET /media` `fileName` index fix takes effect in memory.

---

## 5. Final Readiness Assessment

- **Local Full-Stack Readiness:** **READY** — All 5 navigation sections, all 17 screens, Demo Mode, Local Backend persistence, real 7.95 MB video upload/retrieval, Personal Cooking Twin, Cooking DNA, Gesture-to-Quantity, Recipe Rescue, Dadi Dictionary, and Desktop/Tablet/Mobile responsive layouts passed **36 / 36** real Chrome checks and **46 / 46** automated tests with zero console or network errors.
- **AWS Cloud Readiness:** **STAGED / AWAITING DEPLOYMENT APPROVAL** — `dist/andaaz-se-api.zip` (75.17 KB) is built and cold-start verified; live AWS connection will become active once you approve deploying Lambda, enabling API Gateway `$default` route + CORS, and adding the S3 `andaazse7319` CORS rule.

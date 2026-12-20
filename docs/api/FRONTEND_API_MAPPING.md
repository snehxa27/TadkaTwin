# Andaaz Se — Frontend-to-Backend API Mapping

Every screen in `frontend/src/views/` maps directly to documented endpoints in [API_DOCUMENTATION.md](file:///Users/sneha/Desktop/andaaz-se-api/API_DOCUMENTATION.md) via [frontend/src/api/client.mjs](file:///Users/sneha/Desktop/andaaz-se-api/frontend/src/api/client.mjs).

| Screen / Hash Route | Frontend View Module | Client Method(s) | Backend Endpoint(s) | Auth |
|---|---|---|---|---|
| 1. Landing (`#/`) | `views/landing.mjs` | — (public editorial showcase) | — | Public |
| 2. Sign Up & Login (`#/auth`) | `views/auth.mjs` | `login`, `register`, auto `POST /auth/refresh` | `POST /auth/login`, `POST /auth/register`, `POST /auth/refresh` | Public |
| 3. Onboarding (`#/onboarding`) | `views/auth.mjs` | `getDna`, `updateMe`, `updateDna` | `GET /cooking-dna`, `PATCH /auth/me`, `PATCH /cooking-dna` | Bearer |
| 4. Home Dashboard (`#/home`) | `views/dashboard.mjs` | `listRecipes`, `listSessions`, `getDna`, `getTwinSummary` | `GET /recipes`, `GET /sessions`, `GET /cooking-dna`, `GET /cooking-twin/summary` | Bearer |
| 5. Recipe Library (`#/recipes`) | `views/recipes.mjs` | `listRecipes` | `GET /recipes` (`q`, `ingredient`, `dishType`, `scope`) | Optional |
| 6. Recipe Detail (`#/recipes/:id`) | `views/recipes.mjs` | `getRecipe`, `scaleRecipe`, `startSession`, `adaptRecipe`, `predictRecipe`, `deleteRecipe` | `GET /recipes/:id`, `POST /recipes/:id/scale`, `POST /sessions`, `POST /cooking-twin/adapt`, `POST /cooking-twin/predict`, `DELETE /recipes/:id` | Optional / Bearer |
| 7. Create & Edit Recipe (`#/recipes/new`, `#/recipes/:id/edit`) | `views/recipes.mjs` | `getRecipe`, `createRecipe`, `updateRecipe` | `GET /recipes/:id`, `POST /recipes`, `PUT /recipes/:id` | Bearer |
| 8. Session Workspace (`#/sessions`, `#/sessions/:id`) | `views/sessions.mjs` | `listSessions`, `listRecipes`, `startSession`, `getSession`, `pauseSession`, `resumeSession`, `completeSession`, `deleteSession` | `GET/POST /sessions`, `GET/DELETE /sessions/:id`, `POST /sessions/:id/{pause,resume,complete}` | Bearer |
| 9. Stage Tracker (`#/sessions/:id/stages`) | `views/sessions.mjs` | `listStages`, `addStage`, `updateStage`, `deleteStage`, `recognizeStage` | `GET/POST /sessions/:id/stages`, `PATCH/DELETE /sessions/:id/stages/:stgId`, `POST /intelligence/recognize-stage` | Bearer |
| 10. Media Uploads (`#/media`) | `views/media.mjs` | `listMedia`, `listSessions`, `prepareImage`, `prepareVideo`, `uploadBinaryToSignedUrl`, `confirmMedia`, `getMedia`, `deleteMedia` | `GET /media`, `POST /media/prepare-{image,video}`, `PUT <signedUrl>`, `POST /media/:id/confirm`, `GET/DELETE /media/:id` | Bearer |
| 11. Evidence Timeline (`#/sessions/:id/timeline`) | `views/sessions.mjs` | `getTimeline`, `listStages`, `listMedia`, `addFrame`, `addObservation` | `GET /sessions/:id/timeline`, `POST /sessions/:id/frames`, `POST /sessions/:id/observations` | Bearer |
| 12. Dadi Dictionary (`#/dadi-dictionary`) | `views/dadi.mjs` | `listDadiTerms`, `lookupDadiTerm`, `createDadiTerm`, `deleteDadiTerm` | `GET /dadi-dictionary`, `GET /dadi-dictionary/lookup`, `POST /dadi-dictionary`, `DELETE /dadi-dictionary/:termId` | Optional / Bearer |
| 13. Gesture-to-Quantity (`#/gestures`) | `views/gestures.mjs` | `listGestures` (cached), `estimateGesture` | `GET /intelligence/gestures`, `POST /intelligence/gesture-to-quantity` | Optional |
| 14. Cooking DNA (`#/cooking-dna`) | `views/dna.mjs` | `getDna`, `updateDna`, `recomputeDna`, `calibrateGesture` | `GET/PATCH /cooking-dna`, `POST /cooking-dna/recompute`, `POST /cooking-dna/calibration` | Bearer |
| 15. Personal Cooking Twin (`#/twin`) | `views/twin.mjs` | `listReferencePatterns`, `listSessions`, `createReferencePattern`, `deleteReferencePattern`, `compareTwin` | `GET/POST /cooking-twin/reference-patterns`, `DELETE /cooking-twin/reference-patterns/:id`, `POST /cooking-twin/compare` | Bearer |
| 16. Recipe Rescue (`#/rescue`) | `views/rescue.mjs` | `diagnoseRescue`, `listRescueHistory`, `submitRescueFeedback` | `POST /rescue/diagnose`, `GET /rescue/history`, `POST /rescue/:id/feedback` | Optional / Bearer |
| 17. Profile & Settings (`#/settings`) | `views/settings.mjs` | `getHealth`, `updateMe` | `GET /health`, `PATCH /auth/me` | Optional / Bearer |

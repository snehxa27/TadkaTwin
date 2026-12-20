// Typed API client connecting all 67 Andaaz Se backend endpoints.
// Never synthesizes fake successful API responses when a backend call fails.

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function createApiClient({ store, fetchImpl = null }) {
  const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args));
  let refreshPromise = null;
  const catalogCache = new Map();

  async function cachedGet(key, fn) {
    const cacheKey = `${store.getApiBaseUrl() || "none"}:${key}`;
    if (catalogCache.has(cacheKey)) return catalogCache.get(cacheKey);
    const data = await fn();
    catalogCache.set(cacheKey, data);
    return data;
  }

  async function tryRefreshToken(baseUrl) {
    const { refreshToken } = store.getState();
    if (!refreshToken) return false;
    if (refreshPromise) return refreshPromise;

    refreshPromise = (async () => {
      try {
        const res = await doFetch(`${baseUrl}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken })
        });
        if (!res.ok) return false;
        const json = await res.json();
        if (json?.success && json.data?.tokens?.accessToken) {
          store.setSession(json.data);
          return true;
        }
        return false;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();

    return refreshPromise;
  }

  async function request(method, path, { body = null, query = null, auth = true, retryOn401 = true } = {}) {
    const baseUrl = store.getApiBaseUrl();
    if (!baseUrl) {
      throw new ApiError(0, "NO_BACKEND_URL", "No live backend URL is configured. Switch from Demo Mode to Local or AWS API in Settings.");
    }

    let url = `${baseUrl}${path}`;
    if (query) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const str = qs.toString();
      if (str) url += `?${str}`;
    }

    const headers = {};
    if (body !== null && body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const token = store.getState().accessToken;
    if (auth && token) {
      headers.Authorization = `Bearer ${token}`;
    }

    let res;
    try {
      res = await doFetch(url, {
        method,
        headers,
        body: body !== null && body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (err) {
      const isAws = /\.execute-api\./i.test(baseUrl);
      const hint = isAws
        ? "Check that AWS API Gateway CORS (OPTIONS preflight) and routes are configured, or switch to Local Backend (npm start)."
        : "Ensure the local server is running (npm start) or switch to Demo Mode.";
      throw new ApiError(
        0,
        "NETWORK_UNREACHABLE",
        `Unable to reach backend at ${baseUrl}. ${hint}`
      );
    }

    if (res.status === 401 && auth && retryOn401 && store.getState().refreshToken) {
      const refreshed = await tryRefreshToken(baseUrl);
      if (refreshed) {
        return request(method, path, { body, query, auth, retryOn401: false });
      }
      store.logout();
    }

    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const errObj = parsed?.error || {};
      throw new ApiError(
        res.status,
        errObj.code || `HTTP_${res.status}`,
        errObj.message || `Request failed with status ${res.status}`,
        errObj.details || null
      );
    }

    return parsed?.data !== undefined ? parsed.data : parsed;
  }

  return {
    request,

    // Health & Root
    getRoot: () => request("GET", "/", { auth: false }),
    getHealth: () => request("GET", "/health", { auth: false }),

    // Auth & Profile
    register: (body) => request("POST", "/auth/register", { body, auth: false }),
    login: (body) => request("POST", "/auth/login", { body, auth: false }),
    getMe: () => request("GET", "/auth/me"),
    updateMe: (body) => request("PATCH", "/auth/me", { body }),

    // Recipes
    listRecipes: (query) => request("GET", "/recipes", { query }),
    getRecipe: (id, query) => request("GET", `/recipes/${encodeURIComponent(id)}`, { query }),
    createRecipe: (body) => request("POST", "/recipes", { body }),
    updateRecipe: (id, body) => request("PUT", `/recipes/${encodeURIComponent(id)}`, { body }),
    deleteRecipe: (id) => request("DELETE", `/recipes/${encodeURIComponent(id)}`),
    scaleRecipe: (id, servings) => request("POST", `/recipes/${encodeURIComponent(id)}/scale`, { body: { servings } }),

    // Sessions & Stages
    listSessions: (query) => request("GET", "/sessions", { query }),
    getSession: (id) => request("GET", `/sessions/${encodeURIComponent(id)}`),
    startSession: (body) => request("POST", "/sessions", { body }),
    updateSession: (id, body) => request("PATCH", `/sessions/${encodeURIComponent(id)}`, { body }),
    pauseSession: (id) => request("POST", `/sessions/${encodeURIComponent(id)}/pause`),
    resumeSession: (id) => request("POST", `/sessions/${encodeURIComponent(id)}/resume`),
    completeSession: (id, body) => request("POST", `/sessions/${encodeURIComponent(id)}/complete`, { body }),
    deleteSession: (id) => request("DELETE", `/sessions/${encodeURIComponent(id)}`),

    listStages: (sid) => request("GET", `/sessions/${encodeURIComponent(sid)}/stages`),
    addStage: (sid, body) => request("POST", `/sessions/${encodeURIComponent(sid)}/stages`, { body }),
    updateStage: (sid, stgId, body) => request("PATCH", `/sessions/${encodeURIComponent(sid)}/stages/${encodeURIComponent(stgId)}`, { body }),
    deleteStage: (sid, stgId) => request("DELETE", `/sessions/${encodeURIComponent(sid)}/stages/${encodeURIComponent(stgId)}`),

    // Frames, Observations & Timeline
    getTimeline: (sid) => request("GET", `/sessions/${encodeURIComponent(sid)}/timeline`),
    listFrames: (sid, query) => request("GET", `/sessions/${encodeURIComponent(sid)}/frames`, { query }),
    addFrame: (sid, body) => request("POST", `/sessions/${encodeURIComponent(sid)}/frames`, { body }),
    deleteFrame: (sid, fid) => request("DELETE", `/sessions/${encodeURIComponent(sid)}/frames/${encodeURIComponent(fid)}`),
    listObservations: (sid, query) => request("GET", `/sessions/${encodeURIComponent(sid)}/observations`, { query }),
    addObservation: (sid, body) => request("POST", `/sessions/${encodeURIComponent(sid)}/observations`, { body }),

    // Media
    prepareImage: (body) => request("POST", "/media/prepare-image", { body }),
    prepareVideo: (body) => request("POST", "/media/prepare-video", { body }),
    confirmMedia: (id, body) => request("POST", `/media/${encodeURIComponent(id)}/confirm`, { body }),
    listMedia: (query) => request("GET", "/media", { query }),
    getMedia: (id) => request("GET", `/media/${encodeURIComponent(id)}`),
    deleteMedia: (id) => request("DELETE", `/media/${encodeURIComponent(id)}`),
    processVideo: (id, body = {}) => request("POST", `/media/${encodeURIComponent(id)}/process`, { body }),
    listVideoFrames: (id) => request("GET", `/media/${encodeURIComponent(id)}/frames`),
    listVideoJobs: (query) => request("GET", "/video-jobs", { query }),
    getVideoJob: (jobId) => request("GET", `/video-jobs/${encodeURIComponent(jobId)}`),
    listAiProviders: () => request("GET", "/ai/providers", { auth: false }),
    analyzeVideo: (id, body = {}) => request("POST", `/media/${encodeURIComponent(id)}/analyze`, { body }),
    getVideoAnalysis: (id) => request("GET", `/media/${encodeURIComponent(id)}/analysis`),
    generateRecipeDraft: (id, body = {}) => request("POST", `/media/${encodeURIComponent(id)}/recipe-draft`, { body }),
    verifyObservation: (mediaId, obsId, body) =>
      request("PATCH", `/media/${encodeURIComponent(mediaId)}/observations/${encodeURIComponent(obsId)}`, { body }),
    listAiJobs: (query) => request("GET", "/ai-jobs", { query }),
    getAiJob: (jobId, { lightweight = false } = {}) =>
      request("GET", `/ai-jobs/${encodeURIComponent(jobId)}`, { query: lightweight ? { lightweight: 1 } : null }),
    async uploadBinaryToSignedUrl(uploadSpec, fileOrBytes, contentType, { onProgress } = {}) {
      // Use XHR in browsers so large cooking video PUTs report real byte progress to S3/local storage.
      if (!fetchImpl && typeof onProgress === "function" && typeof globalThis.XMLHttpRequest === "function") {
        return new Promise((resolve, reject) => {
          const xhr = new globalThis.XMLHttpRequest();
          xhr.open(uploadSpec.method || "PUT", uploadSpec.url, true);
          xhr.setRequestHeader("Content-Type", contentType);
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable && ev.total > 0) {
              onProgress({ loaded: ev.loaded, total: ev.total, percent: Math.min(99, Math.round((ev.loaded / ev.total) * 100)) });
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              onProgress({ loaded: fileOrBytes?.size || 1, total: fileOrBytes?.size || 1, percent: 100 });
              resolve({ etag: xhr.getResponseHeader("etag") || undefined });
            } else {
              reject(new ApiError(xhr.status, "UPLOAD_FAILED", `Storage upload rejected with HTTP ${xhr.status}`));
            }
          };
          xhr.onerror = () => reject(new ApiError(0, "UPLOAD_FAILED", "Upload failed (network error or S3 bucket CORS blocked browser PUT)."));
          xhr.onabort = () => reject(new ApiError(0, "UPLOAD_ABORTED", "Upload was cancelled."));
          xhr.send(fileOrBytes);
        });
      }

      const res = await doFetch(uploadSpec.url, {
        method: uploadSpec.method || "PUT",
        headers: { "Content-Type": contentType },
        body: fileOrBytes
      });
      if (!res.ok) {
        throw new ApiError(res.status, "UPLOAD_FAILED", `Binary upload failed with status ${res.status}`);
      }
      if (typeof onProgress === "function") {
        const size = fileOrBytes?.size ?? fileOrBytes?.byteLength ?? 1;
        onProgress({ loaded: size, total: size, percent: 100 });
      }
      return { etag: res.headers.get("etag") || undefined };
    },

    // Dadi Dictionary
    listDadiTerms: (query) => request("GET", "/dadi-dictionary", { query }),
    lookupDadiTerm: (q) => request("GET", "/dadi-dictionary/lookup", { query: { q } }),
    createDadiTerm: (body) => request("POST", "/dadi-dictionary", { body }),
    deleteDadiTerm: (id) => request("DELETE", `/dadi-dictionary/${encodeURIComponent(id)}`),

    // Intelligence (Gestures & Stage Recognition — static catalogs cached per backend URL)
    listGestures: () => cachedGet("gestures", () => request("GET", "/intelligence/gestures", { auth: false })),
    estimateGesture: (body) => request("POST", "/intelligence/gesture-to-quantity", { body }),
    listStageModels: () => cachedGet("stage-models", () => request("GET", "/intelligence/stage-models", { auth: false })),
    recognizeStage: (body) => request("POST", "/intelligence/recognize-stage", { body, auth: false }),

    // Cooking DNA
    getDna: () => request("GET", "/cooking-dna"),
    updateDna: (body) => request("PATCH", "/cooking-dna", { body }),
    recomputeDna: () => request("POST", "/cooking-dna/recompute"),
    calibrateGesture: (body) => request("POST", "/cooking-dna/calibration", { body }),

    // Personal Cooking Twin
    getTwinSummary: () => request("GET", "/cooking-twin/summary"),
    adaptRecipe: (body) => request("POST", "/cooking-twin/adapt", { body }),
    predictRecipe: (body) => request("POST", "/cooking-twin/predict", { body }),
    listReferencePatterns: (query) => request("GET", "/cooking-twin/reference-patterns", { query }),
    getReferencePattern: (id) => request("GET", `/cooking-twin/reference-patterns/${encodeURIComponent(id)}`),
    createReferencePattern: (body) => request("POST", "/cooking-twin/reference-patterns", { body }),
    deleteReferencePattern: (id) => request("DELETE", `/cooking-twin/reference-patterns/${encodeURIComponent(id)}`),
    compareTwin: (body) => request("POST", "/cooking-twin/compare", { body }),

    // Recipe Rescue
    listRescueProblems: () => cachedGet("rescue-problems", () => request("GET", "/rescue/problems", { auth: false })),
    diagnoseRescue: (body) => request("POST", "/rescue/diagnose", { body }),
    listRescueHistory: () => request("GET", "/rescue/history"),
    submitRescueFeedback: (id, body) => request("POST", `/rescue/${encodeURIComponent(id)}/feedback`, { body })
  };
}

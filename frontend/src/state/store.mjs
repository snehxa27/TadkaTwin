import { loadBackendConfig, saveBackendConfig, resolveApiBaseUrl } from "../config.mjs";
import { createDemoState } from "./demoData.mjs";

const AUTH_STORAGE_KEY = "andaazse.auth.v1";
const PREFS_STORAGE_KEY = "andaazse.uiPrefs.v1";

function loadUiPrefs() {
  const st = safeStorage();
  if (!st) return { favoriteRecipeIds: [], recentlyViewedRecipeIds: [] };
  try {
    const parsed = JSON.parse(st.getItem(PREFS_STORAGE_KEY) || "{}");
    return {
      favoriteRecipeIds: Array.isArray(parsed.favoriteRecipeIds) ? parsed.favoriteRecipeIds : [],
      recentlyViewedRecipeIds: Array.isArray(parsed.recentlyViewedRecipeIds) ? parsed.recentlyViewedRecipeIds : []
    };
  } catch {
    return { favoriteRecipeIds: [], recentlyViewedRecipeIds: [] };
  }
}

function safeStorage() {
  try {
    return typeof globalThis.window !== "undefined" && globalThis.window?.localStorage
      ? globalThis.window.localStorage
      : null;
  } catch {
    return null;
  }
}

export function createAppStore() {
  const listeners = new Set();

  function loadSavedAuth() {
    const st = safeStorage();
    if (!st) return { user: null, accessToken: null, refreshToken: null };
    try {
      const raw = st.getItem(AUTH_STORAGE_KEY);
      if (!raw) return { user: null, accessToken: null, refreshToken: null };
      const parsed = JSON.parse(raw);
      return {
        user: parsed.user || null,
        accessToken: parsed.accessToken || null,
        refreshToken: parsed.refreshToken || null
      };
    } catch {
      return { user: null, accessToken: null, refreshToken: null };
    }
  }

  const savedAuth = loadSavedAuth();
  const savedPrefs = loadUiPrefs();
  const backendConfig = loadBackendConfig();

  const state = {
    backendConfig,
    backendHealth: null,
    user: backendConfig.mode === "demo" ? null : savedAuth.user,
    accessToken: backendConfig.mode === "demo" ? null : savedAuth.accessToken,
    refreshToken: backendConfig.mode === "demo" ? null : savedAuth.refreshToken,
    pendingRecipeDraft: null,
    pendingRecipeSearch: "",
    favoriteRecipeIds: savedPrefs.favoriteRecipeIds,
    recentlyViewedRecipeIds: savedPrefs.recentlyViewedRecipeIds,
    demo: createDemoState()
  };

  function persistUiPrefs() {
    const st = safeStorage();
    if (!st) return;
    try {
      st.setItem(PREFS_STORAGE_KEY, JSON.stringify({
        favoriteRecipeIds: state.favoriteRecipeIds,
        recentlyViewedRecipeIds: state.recentlyViewedRecipeIds
      }));
    } catch { /* ignore */ }
  }

  function persistAuth() {
    const st = safeStorage();
    if (!st) return;
    if (state.accessToken && state.user) {
      st.setItem(AUTH_STORAGE_KEY, JSON.stringify({
        user: state.user,
        accessToken: state.accessToken,
        refreshToken: state.refreshToken
      }));
    } else {
      st.removeItem(AUTH_STORAGE_KEY);
    }
  }

  function notify() {
    for (const fn of listeners) fn(state);
  }

  return {
    getState() {
      return state;
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    isDemoMode() {
      return state.backendConfig.mode === "demo";
    },

    isAuthenticated() {
      return state.backendConfig.mode === "demo" || Boolean(state.accessToken && state.user);
    },

    getActiveUser() {
      return state.backendConfig.mode === "demo" ? state.demo.user : state.user;
    },

    getApiBaseUrl() {
      return resolveApiBaseUrl(state.backendConfig);
    },

    setSession({ user, tokens }) {
      state.user = user;
      state.accessToken = tokens?.accessToken || state.accessToken;
      state.refreshToken = tokens?.refreshToken || state.refreshToken;
      persistAuth();
      notify();
    },

    updateUser(user) {
      if (state.backendConfig.mode === "demo") {
        state.demo.user = { ...state.demo.user, ...user };
      } else {
        state.user = { ...(state.user || {}), ...user };
        persistAuth();
      }
      notify();
    },

    logout() {
      state.user = null;
      state.accessToken = null;
      state.refreshToken = null;
      persistAuth();
      if (state.backendConfig.mode === "demo") {
        state.backendConfig = saveBackendConfig({ mode: "local" });
      }
      notify();
    },

    setBackendConfig(patch) {
      state.backendConfig = saveBackendConfig(patch);
      state.backendHealth = null;
      if (state.backendConfig.mode !== "demo") {
        const restored = loadSavedAuth();
        state.user = restored.user;
        state.accessToken = restored.accessToken;
        state.refreshToken = restored.refreshToken;
      }
      notify();
      return state.backendConfig;
    },

    enterDemoMode() {
      state.demo = createDemoState();
      state.backendConfig = saveBackendConfig({ mode: "demo" });
      state.backendHealth = null;
      notify();
    },

    setBackendHealth(health) {
      state.backendHealth = health;
      notify();
    },

    setPendingRecipeDraft(draft) {
      state.pendingRecipeDraft = draft || null;
    },

    getPendingRecipeDraft() {
      return state.pendingRecipeDraft;
    },

    clearPendingRecipeDraft() {
      state.pendingRecipeDraft = null;
    },

    isFavoriteRecipe(recipeId) {
      return state.favoriteRecipeIds.includes(recipeId);
    },

    toggleFavoriteRecipe(recipeId) {
      if (!recipeId) return false;
      const exists = state.favoriteRecipeIds.includes(recipeId);
      state.favoriteRecipeIds = exists
        ? state.favoriteRecipeIds.filter((id) => id !== recipeId)
        : [recipeId, ...state.favoriteRecipeIds].slice(0, 60);
      persistUiPrefs();
      return !exists;
    },

    getFavoriteRecipeIds() {
      return [...state.favoriteRecipeIds];
    },

    recordViewedRecipe(recipeId) {
      if (!recipeId) return;
      state.recentlyViewedRecipeIds = [
        recipeId,
        ...state.recentlyViewedRecipeIds.filter((id) => id !== recipeId)
      ].slice(0, 12);
      persistUiPrefs();
    },

    getRecentlyViewedRecipeIds() {
      return [...state.recentlyViewedRecipeIds];
    },

    setPendingRecipeSearch(query) {
      state.pendingRecipeSearch = String(query || "").trim();
    },

    consumePendingRecipeSearch() {
      const q = state.pendingRecipeSearch;
      state.pendingRecipeSearch = "";
      return q;
    }
  };
}

// Runtime backend environment configuration.
// Supports switching cleanly between Local Backend, AWS API Gateway, and explicit Demo Mode.
const STORAGE_KEY = "andaazse.backendConfig.v1";

function safeStorage() {
  try {
    return typeof globalThis.window !== "undefined" && globalThis.window?.localStorage
      ? globalThis.window.localStorage
      : null;
  } catch {
    return null;
  }
}

export const DEFAULT_AWS_API_URL = "https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com";

export function normalizeBaseUrl(raw = "") {
  return String(raw || "")
    .trim()
    .replace(/\/health\/?$/i, "")
    .replace(/\/+$/, "");
}

export function getRuntimeDefaults() {
  const injected = globalThis.__ANDAAZ_CONFIG__ || {};
  return {
    mode: injected.DEFAULT_BACKEND_MODE || "aws", // "aws" | "local" | "demo"
    localBaseUrl: normalizeBaseUrl(injected.LOCAL_API_BASE_URL || "http://127.0.0.1:3000"),
    awsBaseUrl: normalizeBaseUrl(injected.AWS_API_BASE_URL || DEFAULT_AWS_API_URL)
  };
}

export function loadBackendConfig() {
  const defaults = getRuntimeDefaults();
  const storage = safeStorage();
  if (!storage) return defaults;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const saved = JSON.parse(raw);
    return {
      mode: ["local", "aws", "demo"].includes(saved.mode) ? saved.mode : defaults.mode,
      localBaseUrl: saved.localBaseUrl || defaults.localBaseUrl,
      awsBaseUrl: saved.awsBaseUrl ?? defaults.awsBaseUrl
    };
  } catch {
    return defaults;
  }
}

export function saveBackendConfig(patch) {
  const current = loadBackendConfig();
  const next = {
    mode: ["local", "aws", "demo"].includes(patch.mode) ? patch.mode : current.mode,
    localBaseUrl: normalizeBaseUrl(patch.localBaseUrl ?? current.localBaseUrl),
    awsBaseUrl: normalizeBaseUrl(patch.awsBaseUrl ?? current.awsBaseUrl)
  };
  const storage = safeStorage();
  if (storage) {
    storage.setItem(STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

export function resolveApiBaseUrl(cfg = loadBackendConfig()) {
  if (cfg.mode === "demo") return null;
  if (cfg.mode === "aws") return cfg.awsBaseUrl || null;
  return cfg.localBaseUrl || "http://127.0.0.1:3000";
}

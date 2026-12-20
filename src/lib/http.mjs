import crypto from "node:crypto";
import { PayloadTooLargeError, ValidationError } from "./errors.mjs";

const BASE_SECURITY_HEADERS = {
  "Content-Type": "application/json",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store"
};

export function corsHeaders(origin, allowedOrigin = "*") {
  if (allowedOrigin === "*") {
    return {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Request-Id",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    };
  }
  const allowList = allowedOrigin.split(",").map((s) => s.trim()).filter(Boolean);
  const matched = origin ? (allowList.includes(origin) ? origin : null) : allowList[0];
  return {
    ...(matched ? { "Access-Control-Allow-Origin": matched } : {}),
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Request-Id",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS"
  };
}

export function jsonResponse(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders
    },
    body: JSON.stringify(payload)
  };
}

export function binaryResponse(statusCode, buffer, contentType, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      ...extraHeaders
    },
    isBase64Encoded: true,
    body: buffer.toString("base64")
  };
}

export function normalizeHeaders(raw = {}) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (v !== undefined) out[k.toLowerCase()] = String(v);
  }
  return out;
}

export function normalizeEvent(event = {}, context = null) {
  const headers = normalizeHeaders(event.headers);
  const method = (
    event.requestContext?.http?.method ||
    event.httpMethod ||
    "GET"
  ).toUpperCase();

  const rawPath = event.rawPath || event.path || "/";
  const path = rawPath.length > 1 && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;

  const query = {};
  if (event.queryStringParameters && typeof event.queryStringParameters === "object") {
    for (const [k, v] of Object.entries(event.queryStringParameters)) {
      if (v !== undefined && v !== null) query[k] = String(v);
    }
  } else if (event.rawQueryString) {
    const params = new URLSearchParams(event.rawQueryString);
    for (const [k, v] of params.entries()) query[k] = v;
  }

  const ip =
    event.requestContext?.http?.sourceIp ||
    event.requestContext?.identity?.sourceIp ||
    headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    "127.0.0.1";

  const requestId =
    headers["x-request-id"] ||
    event.requestContext?.requestId ||
    context?.awsRequestId ||
    crypto.randomUUID();

  const host = headers.host || "localhost:3000";
  const proto = headers["x-forwarded-proto"] || "http";
  const baseUrl = `${proto}://${host}`;

  return {
    method,
    path,
    query,
    headers,
    ip,
    requestId,
    baseUrl,
    rawBody: event.body ?? null,
    isBase64Encoded: Boolean(event.isBase64Encoded)
  };
}

export function parseJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.rawBody === null || req.rawBody === undefined || req.rawBody === "") {
    return {};
  }
  if (typeof req.rawBody === "object" && !Buffer.isBuffer(req.rawBody)) {
    return stripDangerousKeys(req.rawBody);
  }
  const text = req.isBase64Encoded
    ? Buffer.from(String(req.rawBody), "base64").toString("utf8")
    : String(req.rawBody);

  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new PayloadTooLargeError(`JSON body exceeds maximum size of ${maxBytes} bytes`);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ValidationError("Request body must be a JSON object");
  }
  return stripDangerousKeys(parsed);
}

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function stripDangerousKeys(value) {
  if (Array.isArray(value)) {
    return value.map(stripDangerousKeys);
  }
  if (value && typeof value === "object") {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      clean[k] = stripDangerousKeys(v);
    }
    return clean;
  }
  return value;
}

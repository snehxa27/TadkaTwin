import crypto from "node:crypto";
import { promisify } from "node:util";
import { AppError, UnauthorizedError } from "./errors.mjs";

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_KEYLEN = 64;

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

function ensureSecret(secret) {
  if (!secret || secret.length < 32) {
    throw new AppError(
      500,
      "AUTH_MISCONFIGURED",
      "JWT_SECRET must be configured with at least 32 characters"
    );
  }
  return secret;
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN);
  return `scrypt$${salt}$${Buffer.from(derived).toString("hex")}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== "string" || typeof storedHash !== "string") return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hexHash] = parts;
  if (!/^[0-9a-f]+$/i.test(hexHash) || hexHash.length !== SCRYPT_KEYLEN * 2) return false;
  const expected = Buffer.from(hexHash, "hex");
  const derived = Buffer.from(await scryptAsync(password, salt, SCRYPT_KEYLEN));
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// Equalizes login timing when an email is not found to prevent timing-based account enumeration.
export async function dummyPasswordVerify(password) {
  await scryptAsync(String(password || "dummy"), "00112233445566778899aabbccddeeff", SCRYPT_KEYLEN);
}

export function signJwt(payload, secret, ttlSeconds) {
  const key = ensureSecret(secret);
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + ttlSeconds,
      jti: crypto.randomUUID()
    })
  );
  const data = `${header}.${body}`;
  const sig = crypto.createHmac("sha256", key).update(data).digest();
  return `${data}.${base64UrlEncode(sig)}`;
}

export function verifyJwt(token, secret, expectedType = "access") {
  const key = ensureSecret(secret);
  if (typeof token !== "string" || token.length > 4096) {
    throw new UnauthorizedError("Invalid authentication token");
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new UnauthorizedError("Malformed authentication token");
  }
  const [headerB64, payloadB64, sigB64] = parts;

  let header;
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString("utf8"));
  } catch {
    throw new UnauthorizedError("Malformed token header");
  }
  if (header.alg !== "HS256" || header.typ !== "JWT") {
    throw new UnauthorizedError("Unsupported token algorithm");
  }

  const expectedSig = crypto
    .createHmac("sha256", key)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const actualSig = base64UrlDecode(sigB64);

  if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
    throw new UnauthorizedError("Invalid token signature");
  }

  let claims;
  try {
    claims = JSON.parse(base64UrlDecode(payloadB64).toString("utf8"));
  } catch {
    throw new UnauthorizedError("Malformed token payload");
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= now) {
    throw new UnauthorizedError("Authentication token has expired");
  }
  if (typeof claims.nbf === "number" && claims.nbf > now) {
    throw new UnauthorizedError("Authentication token is not active yet");
  }
  if (expectedType && claims.type !== expectedType) {
    throw new UnauthorizedError("Invalid token type");
  }
  if (!claims.sub) {
    throw new UnauthorizedError("Token missing subject");
  }

  return claims;
}

export function extractBearerToken(headers = {}) {
  const auth = headers.authorization;
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : null;
}

export function requireAuth(req, config) {
  const token = extractBearerToken(req.headers);
  if (!token) {
    throw new UnauthorizedError("Missing Bearer token in Authorization header");
  }
  const claims = verifyJwt(token, config.auth.jwtSecret, "access");
  return {
    userId: claims.sub,
    email: claims.email,
    name: claims.name,
    role: claims.role || "cook"
  };
}

export function optionalAuth(req, config) {
  const token = extractBearerToken(req.headers);
  if (!token) return null;
  try {
    const claims = verifyJwt(token, config.auth.jwtSecret, "access");
    return {
      userId: claims.sub,
      email: claims.email,
      name: claims.name,
      role: claims.role || "cook"
    };
  } catch {
    return null;
  }
}

export function signShortToken(payload, secret, ttlSeconds = 900) {
  return signJwt({ ...payload, type: "signed_url" }, secret, ttlSeconds);
}

export function verifyShortToken(token, secret) {
  return verifyJwt(token, secret, "signed_url");
}

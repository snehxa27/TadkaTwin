import { ValidationError } from "./errors.mjs";

export function cleanString(value, { maxLen = 500, trim = true } = {}) {
  if (typeof value !== "string") return null;
  // Strip control characters except newline/tab
  const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  const finalStr = trim ? cleaned.trim() : cleaned;
  return finalStr.length > maxLen ? finalStr.slice(0, maxLen) : finalStr;
}

export function validateString(value, field, opts = {}) {
  const { required = false, min = 0, max = 500, pattern = null, enumValues = null, trim = true } = opts;
  if (value === undefined || value === null || value === "") {
    if (required) return { error: `${field} is required` };
    return { value: undefined };
  }
  if (typeof value !== "string") {
    return { error: `${field} must be a string` };
  }
  const cleaned = cleanString(value, { maxLen: max + 1, trim });
  if (required && cleaned.trim().length === 0) {
    return { error: `${field} is required` };
  }
  if (cleaned.length < min) {
    return { error: `${field} must be at least ${min} characters` };
  }
  if (cleaned.length > max) {
    return { error: `${field} must be at most ${max} characters` };
  }
  if (enumValues && !enumValues.includes(cleaned)) {
    return { error: `${field} must be one of: ${enumValues.join(", ")}` };
  }
  if (pattern && !pattern.test(cleaned)) {
    return { error: `${field} has an invalid format` };
  }
  return { value: cleaned };
}

export function validateNumber(value, field, opts = {}) {
  const { required = false, min = -Infinity, max = Infinity, integer = false } = opts;
  if (value === undefined || value === null || value === "") {
    if (required) return { error: `${field} is required` };
    return { value: undefined };
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    return { error: `${field} must be a valid number` };
  }
  if (integer && !Number.isInteger(num)) {
    return { error: `${field} must be an integer` };
  }
  if (num < min || num > max) {
    return { error: `${field} must be between ${min} and ${max}` };
  }
  return { value: num };
}

export function validateBoolean(value, field, opts = {}) {
  const { required = false } = opts;
  if (value === undefined || value === null) {
    if (required) return { error: `${field} is required` };
    return { value: undefined };
  }
  if (typeof value !== "boolean") {
    return { error: `${field} must be a boolean` };
  }
  return { value };
}

export function validateStringArray(value, field, opts = {}) {
  const { required = false, maxItems = 50, maxItemLen = 100 } = opts;
  if (value === undefined || value === null) {
    if (required) return { error: `${field} is required` };
    return { value: undefined };
  }
  if (!Array.isArray(value)) {
    return { error: `${field} must be an array` };
  }
  if (value.length > maxItems) {
    return { error: `${field} cannot have more than ${maxItems} items` };
  }
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const res = validateString(value[i], `${field}[${i}]`, { required: true, min: 1, max: maxItemLen });
    if (res.error) return { error: res.error };
    out.push(res.value);
  }
  return { value: out };
}

export function assertValid(checks) {
  const errors = [];
  const data = {};
  for (const [key, res] of Object.entries(checks)) {
    if (res.error) {
      errors.push({ field: key, message: res.error });
    } else if (res.value !== undefined) {
      data[key] = res.value;
    }
  }
  if (errors.length > 0) {
    throw new ValidationError("Request validation failed", errors);
  }
  return data;
}

export function parsePagination(query = {}, { defaultLimit = 25, maxLimit = 100 } = {}) {
  const limitRes = validateNumber(query.limit ?? defaultLimit, "limit", {
    integer: true,
    min: 1,
    max: maxLimit
  });
  const offsetRes = validateNumber(query.offset ?? 0, "offset", {
    integer: true,
    min: 0,
    max: 10000
  });
  if (limitRes.error || offsetRes.error) {
    throw new ValidationError("Invalid pagination parameters", [
      ...(limitRes.error ? [{ field: "limit", message: limitRes.error }] : []),
      ...(offsetRes.error ? [{ field: "offset", message: offsetRes.error }] : [])
    ]);
  }
  return { limit: limitRes.value, offset: offsetRes.value };
}

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{3,64}$/;

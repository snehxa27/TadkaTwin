import crypto from "node:crypto";

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function formatAmzDates(date = new Date()) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodePath(key) {
  return key
    .split("/")
    .map((seg) => encodeRfc3986(seg))
    .join("/");
}

function getSigningKey(secretAccessKey, dateStamp, region, service) {
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, "aws4_request");
}

export function signAwsRequest({
  method,
  host,
  path = "/",
  query = {},
  headers = {},
  body = "",
  region,
  service,
  accessKeyId,
  secretAccessKey,
  sessionToken = "",
  now = new Date()
}) {
  const { amzDate, dateStamp } = formatAmzDates(now);
  const payloadHash = sha256Hex(body);

  const lowerHeaders = { host };
  for (const [k, v] of Object.entries(headers)) {
    lowerHeaders[k.toLowerCase()] = String(v).trim();
  }
  lowerHeaders["x-amz-date"] = amzDate;
  lowerHeaders["x-amz-content-sha256"] = payloadHash;
  if (sessionToken) {
    lowerHeaders["x-amz-security-token"] = sessionToken;
  }

  const sortedKeys = Object.keys(lowerHeaders).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${lowerHeaders[k]}\n`).join("");
  const signedHeaders = sortedKeys.join(";");

  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(String(query[k]))}`)
    .join("&");

  const canonicalRequest = [
    method.toUpperCase(),
    path,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join("\n");

  const signingKey = getSigningKey(secretAccessKey, dateStamp, region, service);
  const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");

  lowerHeaders.authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return lowerHeaders;
}

export function createS3PresignedUrl({
  method = "PUT",
  bucket,
  key,
  region = "us-east-1",
  expiresIn = 900,
  contentType = null,
  accessKeyId,
  secretAccessKey,
  sessionToken = "",
  now = new Date()
}) {
  const { amzDate, dateStamp } = formatAmzDates(now);
  const host = `${bucket}.s3.${region}.amazonaws.com`;
  const canonicalUri = `/${encodePath(key)}`;
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

  const signedHeaderMap = { host };
  if (contentType && method.toUpperCase() === "PUT") {
    signedHeaderMap["content-type"] = contentType;
  }
  const sortedHeaderKeys = Object.keys(signedHeaderMap).sort();
  const signedHeaders = sortedHeaderKeys.join(";");
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${signedHeaderMap[k]}\n`).join("");

  const queryParams = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(Math.min(Math.max(1, expiresIn), 604800)),
    "X-Amz-SignedHeaders": signedHeaders
  };
  if (sessionToken) {
    queryParams["X-Amz-Security-Token"] = sessionToken;
  }

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join("&");

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD"
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join("\n");

  const signingKey = getSigningKey(secretAccessKey, dateStamp, region, "s3");
  const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");

  return {
    url: `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`,
    method: method.toUpperCase(),
    headers: contentType && method.toUpperCase() === "PUT" ? { "Content-Type": contentType } : {},
    expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString()
  };
}

export async function deleteS3Object({
  bucket,
  key,
  region = "us-east-1",
  accessKeyId,
  secretAccessKey,
  sessionToken = "",
  fetchImpl = globalThis.fetch
}) {
  const host = `${bucket}.s3.${region}.amazonaws.com`;
  const canonicalUri = `/${encodePath(key)}`;
  const headers = signAwsRequest({
    method: "DELETE",
    host,
    path: canonicalUri,
    body: "",
    region,
    service: "s3",
    accessKeyId,
    secretAccessKey,
    sessionToken
  });
  const res = await fetchImpl(`https://${host}${canonicalUri}`, {
    method: "DELETE",
    headers
  });
  // S3 returns 204 on delete or 404 if object never uploaded
  if (!res.ok && res.status !== 404) {
    throw new Error(`S3 DeleteObject failed with status ${res.status}`);
  }
  return true;
}

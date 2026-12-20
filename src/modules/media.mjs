import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createS3PresignedUrl, deleteS3Object } from "../aws/sigv4.mjs";
import { stripDbKeys } from "../db/index.mjs";
import { signShortToken, verifyShortToken } from "../lib/auth.mjs";
import { ForbiddenError, NotFoundError, PayloadTooLargeError, UnauthorizedError, ValidationError } from "../lib/errors.mjs";
import { assertValid, validateString, validateNumber, parsePagination } from "../lib/validate.mjs";

const ALLOWED_MIME_TYPES = {
  "image/jpeg": { kind: "image", ext: "jpg", maxBytes: 10 * 1024 * 1024 },
  "image/png": { kind: "image", ext: "png", maxBytes: 10 * 1024 * 1024 },
  "image/webp": { kind: "image", ext: "webp", maxBytes: 10 * 1024 * 1024 },
  "video/mp4": { kind: "video", ext: "mp4", maxBytes: 25 * 1024 * 1024 },
  "video/quicktime": { kind: "video", ext: "mov", maxBytes: 25 * 1024 * 1024 },
  "video/webm": { kind: "video", ext: "webm", maxBytes: 25 * 1024 * 1024 }
};

const PURPOSE_KIND = {
  recipe_cover: "image",
  evidence_frame: "image",
  rescue_photo: "image",
  cooking_video: "video",
  gesture_clip: "video"
};

export function createMediaModule({ store, config, fetchImpl = globalThis.fetch }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  function resolveAwsCreds() {
    return {
      accessKeyId: config.aws.accessKeyId || process.env.AWS_ACCESS_KEY_ID || "",
      secretAccessKey: config.aws.secretAccessKey || process.env.AWS_SECRET_ACCESS_KEY || "",
      sessionToken: config.aws.sessionToken || process.env.AWS_SESSION_TOKEN || ""
    };
  }

  function useS3() {
    const creds = resolveAwsCreds();
    return config.storage.backend === "dynamodb" && Boolean(creds.accessKeyId && creds.secretAccessKey);
  }

  function localFilePath(s3Key) {
    const resolvedRoot = path.resolve(config.storage.localStorageDir);
    const resolvedTarget = path.resolve(resolvedRoot, s3Key);
    if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
      throw new ForbiddenError("Invalid storage key path");
    }
    return resolvedTarget;
  }

  function buildUploadSpec(media, baseUrl) {
    if (useS3()) {
      const creds = resolveAwsCreds();
      const presigned = createS3PresignedUrl({
        method: "PUT",
        bucket: config.aws.s3Bucket,
        key: media.s3Key,
        region: config.aws.region,
        expiresIn: config.storage.presignTtlSeconds,
        contentType: media.mimeType,
        ...creds
      });
      return { storageProvider: "s3", ...presigned };
    }

    const token = signShortToken(
      { sub: media.userId, mediaId: media.mediaId, action: "upload" },
      config.auth.jwtSecret,
      config.storage.presignTtlSeconds
    );
    return {
      storageProvider: "local",
      url: `${baseUrl}/media/local-upload/${media.mediaId}?token=${encodeURIComponent(token)}`,
      method: "PUT",
      headers: { "Content-Type": media.mimeType },
      expiresAt: new Date(Date.now() + config.storage.presignTtlSeconds * 1000).toISOString()
    };
  }

  function buildDownloadSpec(media, baseUrl) {
    if (useS3()) {
      const creds = resolveAwsCreds();
      return createS3PresignedUrl({
        method: "GET",
        bucket: config.aws.s3Bucket,
        key: media.s3Key,
        region: config.aws.region,
        expiresIn: config.storage.presignTtlSeconds,
        ...creds
      });
    }

    const token = signShortToken(
      { sub: media.userId, mediaId: media.mediaId, action: "download" },
      config.auth.jwtSecret,
      config.storage.presignTtlSeconds
    );
    return {
      url: `${baseUrl}/media/local-download/${media.mediaId}?token=${encodeURIComponent(token)}`,
      method: "GET",
      expiresAt: new Date(Date.now() + config.storage.presignTtlSeconds * 1000).toISOString()
    };
  }

  async function requestUploadUrl(user, body, baseUrl, expectedKind = null) {
    const defaultPurpose = expectedKind === "video" ? "cooking_video" : "evidence_frame";
    const data = assertValid({
      mimeType: validateString(body.mimeType, "mimeType", { required: true, max: 80 }),
      sizeBytes: validateNumber(body.sizeBytes, "sizeBytes", {
        required: true,
        integer: true,
        min: 1,
        max: config.security.maxUploadBytes
      }),
      fileName: validateString(body.fileName, "fileName", { max: 160 }),
      sessionId: validateString(body.sessionId, "sessionId", { max: 64 }),
      recipeId: validateString(body.recipeId, "recipeId", { max: 64 }),
      purpose: validateString(body.purpose ?? defaultPurpose, "purpose", {
        enumValues: Object.keys(PURPOSE_KIND)
      })
    });

    const spec = ALLOWED_MIME_TYPES[data.mimeType.toLowerCase()];
    if (!spec) {
      throw new ValidationError(
        `Unsupported mimeType. Allowed: ${Object.keys(ALLOWED_MIME_TYPES).join(", ")}`
      );
    }
    if (expectedKind && spec.kind !== expectedKind) {
      throw new ValidationError(`This endpoint accepts ${expectedKind} MIME types only`);
    }
    if (PURPOSE_KIND[data.purpose] !== spec.kind) {
      throw new ValidationError(`purpose "${data.purpose}" requires a ${PURPOSE_KIND[data.purpose]} MIME type`);
    }
    if (data.sizeBytes > spec.maxBytes) {
      throw new PayloadTooLargeError(
        `${spec.kind} upload exceeds max allowed size of ${spec.maxBytes} bytes`
      );
    }

    // Verify ownership of referenced session or recipe so users cannot attach media to others' resources
    if (data.sessionId) {
      const session = await store.getItem(`SESSION#${data.sessionId}`, "META");
      if (!session) throw new ValidationError("Referenced sessionId not found");
      if (session.userId !== user.userId) {
        throw new ForbiddenError("You do not own the referenced cooking session");
      }
    }
    if (data.recipeId) {
      const recipe = await store.getItem(`RECIPE#${data.recipeId}`, "META");
      if (!recipe) throw new ValidationError("Referenced recipeId not found");
      if (recipe.userId !== user.userId) {
        throw new ForbiddenError("You do not own the referenced recipe");
      }
    }

    const now = new Date().toISOString();
    const mediaId = `med_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const s3Key = `users/${user.userId}/${spec.kind}s/${mediaId}.${spec.ext}`;

    const record = {
      [pkAttr]: `MEDIA#${mediaId}`,
      [skAttr]: "META",
      entityType: "MEDIA",
      mediaId,
      userId: user.userId,
      kind: spec.kind,
      purpose: data.purpose,
      mimeType: data.mimeType.toLowerCase(),
      sizeBytes: data.sizeBytes,
      fileName: data.fileName || `${mediaId}.${spec.ext}`,
      s3Bucket: config.aws.s3Bucket,
      s3Key,
      sessionId: data.sessionId || null,
      recipeId: data.recipeId || null,
      status: "pending",
      createdAt: now,
      uploadedAt: null,
      updatedAt: now
    };

    await store.putItem(record);
    await store.putItem({
      [pkAttr]: `USER#${user.userId}`,
      [skAttr]: `MEDIA#${now}#${mediaId}`,
      entityType: "USER_MEDIA_INDEX",
      mediaId,
      userId: user.userId,
      kind: record.kind,
      purpose: record.purpose,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      fileName: record.fileName,
      s3Key: record.s3Key,
      sessionId: record.sessionId,
      recipeId: record.recipeId,
      status: record.status,
      createdAt: now
    });

    return {
      media: stripDbKeys(record, pkAttr, skAttr),
      upload: buildUploadSpec(record, baseUrl)
    };
  }

  return {
    requestUploadUrl: (user, body, baseUrl) => requestUploadUrl(user, body, baseUrl, null),
    prepareImageUpload: (user, body, baseUrl) => requestUploadUrl(user, body, baseUrl, "image"),
    prepareVideoUpload: (user, body, baseUrl) => requestUploadUrl(user, body, baseUrl, "video"),

    async confirmUpload(mediaId, user, body = {}) {
      const record = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!record) throw new NotFoundError("Media record not found");
      if (record.userId !== user.userId) throw new ForbiddenError("Not authorized for this media item");

      const data = assertValid({
        etag: validateString(body.etag, "etag", { max: 128 }),
        durationSec: validateNumber(body.durationSec, "durationSec", { min: 0, max: 3600 }),
        width: validateNumber(body.width, "width", { integer: true, min: 1, max: 8000 }),
        height: validateNumber(body.height, "height", { integer: true, min: 1, max: 8000 })
      });

      const now = new Date().toISOString();
      const updated = {
        ...record,
        status: "uploaded",
        uploadedAt: record.uploadedAt || now,
        ...(data.etag !== undefined ? { etag: data.etag } : {}),
        ...(data.durationSec !== undefined ? { durationSec: data.durationSec } : {}),
        ...(data.width !== undefined ? { width: data.width } : {}),
        ...(data.height !== undefined ? { height: data.height } : {}),
        updatedAt: now
      };

      await store.putItem(updated);
      await store.putItem({
        [pkAttr]: `USER#${user.userId}`,
        [skAttr]: `MEDIA#${record.createdAt}#${mediaId}`,
        entityType: "USER_MEDIA_INDEX",
        mediaId,
        userId: user.userId,
        kind: updated.kind,
        purpose: updated.purpose,
        mimeType: updated.mimeType,
        sizeBytes: updated.sizeBytes,
        fileName: updated.fileName,
        s3Key: updated.s3Key,
        sessionId: updated.sessionId,
        recipeId: updated.recipeId,
        status: updated.status,
        createdAt: record.createdAt
      });

      return stripDbKeys(updated, pkAttr, skAttr);
    },

    async getById(mediaId, user, baseUrl) {
      const record = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!record) throw new NotFoundError("Media record not found");
      if (record.userId !== user.userId) throw new ForbiddenError("Not authorized for this media item");

      return {
        ...stripDbKeys(record, pkAttr, skAttr),
        download: buildDownloadSpec(record, baseUrl)
      };
    },

    async list(user, query = {}) {
      const { limit, offset } = parsePagination(query);
      const items = await store.queryByPk(`USER#${user.userId}`, {
        skPrefix: "MEDIA#",
        limit: 500,
        scanForward: false
      });
      const kind = query.kind ? String(query.kind) : null;
      const sessionId = query.sessionId ? String(query.sessionId) : null;

      const filtered = items
        .map((m) => stripDbKeys(m, pkAttr, skAttr))
        .filter((m) => (!kind || m.kind === kind) && (!sessionId || m.sessionId === sessionId));

      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        limit,
        offset
      };
    },

    async remove(mediaId, user) {
      const record = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!record) throw new NotFoundError("Media record not found");
      if (record.userId !== user.userId) throw new ForbiddenError("Not authorized for this media item");

      if (useS3()) {
        const creds = resolveAwsCreds();
        await deleteS3Object({
          bucket: record.s3Bucket || config.aws.s3Bucket,
          key: record.s3Key,
          region: config.aws.region,
          ...creds,
          fetchImpl
        });
      } else {
        const target = localFilePath(record.s3Key);
        if (fs.existsSync(target)) {
          fs.unlinkSync(target);
        }
      }
      await store.deleteItem(`MEDIA#${mediaId}`, "META");
      await store.deleteItem(`USER#${user.userId}`, `MEDIA#${record.createdAt}#${mediaId}`);
      return { deleted: true, mediaId };
    },

    async handleLocalUpload(mediaId, token, rawBody, isBase64Encoded, contentType) {
      const claims = verifyShortToken(token, config.auth.jwtSecret);
      if (claims.mediaId !== mediaId || claims.action !== "upload") {
        throw new UnauthorizedError("Invalid upload token");
      }
      const record = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!record || record.userId !== claims.sub) {
        throw new NotFoundError("Media record not found");
      }

      const buf = Buffer.isBuffer(rawBody)
        ? rawBody
        : isBase64Encoded
          ? Buffer.from(String(rawBody || ""), "base64")
          : Buffer.from(String(rawBody || ""), "utf8");

      const spec = ALLOWED_MIME_TYPES[record.mimeType];
      const maxAllowed = Math.min(config.security.maxUploadBytes, spec ? spec.maxBytes : config.security.maxUploadBytes);

      if (buf.length === 0) {
        throw new ValidationError("Upload payload cannot be empty");
      }
      if (buf.length > maxAllowed) {
        throw new PayloadTooLargeError(`Upload exceeds maximum allowed size of ${maxAllowed} bytes`);
      }
      if (contentType && !contentType.toLowerCase().startsWith(record.mimeType)) {
        throw new ValidationError(`Content-Type must match requested mimeType (${record.mimeType})`);
      }

      const target = localFilePath(record.s3Key);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);

      const etag = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32);
      const updated = await this.confirmUpload(mediaId, { userId: record.userId }, { etag });
      return { ...updated, storedBytes: buf.length };
    },

    async handleLocalDownload(mediaId, token) {
      const claims = verifyShortToken(token, config.auth.jwtSecret);
      if (claims.mediaId !== mediaId || claims.action !== "download") {
        throw new UnauthorizedError("Invalid download token");
      }
      const record = await store.getItem(`MEDIA#${mediaId}`, "META");
      if (!record || record.userId !== claims.sub) {
        throw new NotFoundError("Media record not found");
      }
      const target = localFilePath(record.s3Key);
      if (!fs.existsSync(target)) {
        throw new NotFoundError("Uploaded media file not found on local storage");
      }
      return {
        buffer: fs.readFileSync(target),
        mimeType: record.mimeType
      };
    }
  };
}

import crypto from "node:crypto";
import { hashPassword, verifyPassword, dummyPasswordVerify, signJwt, verifyJwt } from "../lib/auth.mjs";
import { AppError, ConflictError, UnauthorizedError, NotFoundError } from "../lib/errors.mjs";
import { assertValid, validateString, EMAIL_REGEX } from "../lib/validate.mjs";

const HAND_SIZES = ["small", "medium", "large"];

function sanitizeUser(user) {
  return {
    userId: user.userId,
    email: user.email,
    name: user.name,
    role: user.role || "cook",
    kitchenRegion: user.kitchenRegion || null,
    handSize: user.handSize || "medium",
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}

function assertJwtSecret(config) {
  if (!config.auth.jwtSecret || config.auth.jwtSecret.length < 32) {
    throw new AppError(500, "AUTH_MISCONFIGURED", "JWT_SECRET must be configured with at least 32 characters");
  }
}

function issueTokens(user, config) {
  const baseClaims = {
    sub: user.userId,
    email: user.email,
    name: user.name,
    role: user.role || "cook"
  };
  return {
    accessToken: signJwt({ ...baseClaims, type: "access" }, config.auth.jwtSecret, config.auth.accessTtlSeconds),
    refreshToken: signJwt({ ...baseClaims, type: "refresh" }, config.auth.jwtSecret, config.auth.refreshTtlSeconds),
    tokenType: "Bearer",
    expiresIn: config.auth.accessTtlSeconds
  };
}

export function createAuthModule({ store, config }) {
  const pkAttr = config.aws.pkAttr;
  const skAttr = config.aws.skAttr;

  return {
    async register(body) {
      assertJwtSecret(config);
      const data = assertValid({
        email: validateString(body.email, "email", { required: true, min: 5, max: 200, pattern: EMAIL_REGEX }),
        password: validateString(body.password, "password", { required: true, min: 8, max: 128, trim: false }),
        name: validateString(body.name, "name", { required: true, min: 2, max: 100 }),
        kitchenRegion: validateString(body.kitchenRegion, "kitchenRegion", { max: 80 }),
        handSize: validateString(body.handSize, "handSize", { enumValues: HAND_SIZES })
      });

      const emailLower = data.email.toLowerCase();
      const userId = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const now = new Date().toISOString();
      const passwordHash = await hashPassword(data.password);

      try {
        await store.putItem(
          {
            [pkAttr]: `EMAIL#${emailLower}`,
            [skAttr]: "PROFILE",
            entityType: "USER_EMAIL",
            userId,
            email: emailLower,
            createdAt: now
          },
          { ifNotExists: true }
        );
      } catch (err) {
        if (err.code === "ConditionalCheckFailedException") {
          throw new ConflictError("An account with this email already exists");
        }
        throw err;
      }

      const user = {
        [pkAttr]: `USER#${userId}`,
        [skAttr]: "PROFILE",
        entityType: "USER",
        userId,
        email: emailLower,
        name: data.name,
        passwordHash,
        role: "cook",
        kitchenRegion: data.kitchenRegion || null,
        handSize: data.handSize || "medium",
        createdAt: now,
        updatedAt: now
      };
      await store.putItem(user);

      return {
        user: sanitizeUser(user),
        tokens: issueTokens(user, config)
      };
    },

    async login(body) {
      assertJwtSecret(config);
      const data = assertValid({
        email: validateString(body.email, "email", { required: true, min: 5, max: 200, pattern: EMAIL_REGEX }),
        password: validateString(body.password, "password", { required: true, min: 1, max: 128, trim: false })
      });

      const emailLower = data.email.toLowerCase();
      const lookup = await store.getItem(`EMAIL#${emailLower}`, "PROFILE");
      if (!lookup) {
        await dummyPasswordVerify(data.password);
        throw new UnauthorizedError("Invalid email or password");
      }

      const user = await store.getItem(`USER#${lookup.userId}`, "PROFILE");
      if (!user) {
        await dummyPasswordVerify(data.password);
        throw new UnauthorizedError("Invalid email or password");
      }

      const ok = await verifyPassword(data.password, user.passwordHash);
      if (!ok) {
        throw new UnauthorizedError("Invalid email or password");
      }

      return {
        user: sanitizeUser(user),
        tokens: issueTokens(user, config)
      };
    },

    async refresh(body) {
      assertJwtSecret(config);
      const data = assertValid({
        refreshToken: validateString(body.refreshToken, "refreshToken", { required: true, min: 20, max: 4096 })
      });

      const claims = verifyJwt(data.refreshToken, config.auth.jwtSecret, "refresh");
      const user = await store.getItem(`USER#${claims.sub}`, "PROFILE");
      if (!user) {
        throw new UnauthorizedError("Account no longer exists");
      }

      return {
        user: sanitizeUser(user),
        tokens: issueTokens(user, config)
      };
    },

    async getProfile(userId) {
      const user = await store.getItem(`USER#${userId}`, "PROFILE");
      if (!user) throw new NotFoundError("User profile not found");
      return sanitizeUser(user);
    },

    async updateProfile(userId, body) {
      const user = await store.getItem(`USER#${userId}`, "PROFILE");
      if (!user) throw new NotFoundError("User profile not found");

      const data = assertValid({
        name: validateString(body.name, "name", { min: 2, max: 100 }),
        kitchenRegion: validateString(body.kitchenRegion, "kitchenRegion", { max: 80 }),
        handSize: validateString(body.handSize, "handSize", { enumValues: HAND_SIZES })
      });

      const updated = {
        ...user,
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.kitchenRegion !== undefined ? { kitchenRegion: data.kitchenRegion } : {}),
        ...(data.handSize !== undefined ? { handSize: data.handSize } : {}),
        updatedAt: new Date().toISOString()
      };
      await store.putItem(updated);
      return sanitizeUser(updated);
    }
  };
}

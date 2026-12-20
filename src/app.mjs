import { loadConfig } from "./config.mjs";
import { createStore } from "./db/index.mjs";
import { requireAuth, optionalAuth } from "./lib/auth.mjs";
import { AppError, NotFoundError, ValidationError, formatErrorBody } from "./lib/errors.mjs";
import {
  binaryResponse,
  corsHeaders,
  jsonResponse,
  normalizeEvent,
  parseJsonBody
} from "./lib/http.mjs";
import { createRateLimiter } from "./lib/rateLimit.mjs";
import { createAuthModule } from "./modules/auth.mjs";
import { createRecipesModule } from "./modules/recipes.mjs";
import { createSessionsModule } from "./modules/sessions.mjs";
import { createStagesModule } from "./modules/stages.mjs";
import { createFramesModule } from "./modules/frames.mjs";
import { createMediaModule } from "./modules/media.mjs";
import { createVideoProcessingModule } from "./modules/videoProcessing.mjs";
import { createVideoAnalysisModule } from "./modules/videoAnalysis.mjs";
import { createDadiDictionaryModule } from "./modules/dadiDictionary.mjs";
import { createGestureIntelligenceModule } from "./modules/gestureIntelligence.mjs";
import { createCookingDnaModule } from "./modules/cookingDna.mjs";
import { createCookingTwinModule } from "./modules/cookingTwin.mjs";
import { createRecipeRescueModule } from "./modules/recipeRescue.mjs";
import { createMultimodalModule } from "./intelligence/multimodal.mjs";
import { createStageRecognitionModule } from "./intelligence/stageRecognition.mjs";

function compileRoute(method, pattern, fn) {
  const paramNames = [];
  const regexStr = pattern
    .split("/")
    .map((part) => {
      if (part.startsWith(":")) {
        paramNames.push(part.slice(1));
        return "([^/]+)";
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return {
    method,
    regex: new RegExp(`^${regexStr}$`),
    paramNames,
    fn
  };
}

function stripStagePrefix(path, stage) {
  if (!stage || stage === "$default") return path;
  const prefix = `/${stage}`;
  if (path === prefix) return "/";
  if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length);
  return path;
}

export function createApp({ config = loadConfig(), store = null, logger = console } = {}) {
  const db = store || createStore(config);
  const rateLimiter = createRateLimiter({
    windowMs: config.security.rateLimitWindowMs,
    maxRequests: config.security.rateLimitMax
  });

  const cookingDna = createCookingDnaModule({ store: db, config });
  const auth = createAuthModule({ store: db, config });
  const recipes = createRecipesModule({ store: db, config });
  const sessions = createSessionsModule({
    store: db,
    config,
    onSessionCompleted: (userId) => cookingDna.recompute(userId)
  });
  const stages = createStagesModule({ store: db, config, sessionsModule: sessions });
  const frames = createFramesModule({ store: db, config, sessionsModule: sessions });
  const multimodal = createMultimodalModule({ store: db, config, sessionsModule: sessions });
  const stageRecognition = createStageRecognitionModule();
  const media = createMediaModule({ store: db, config });
  const videoProcessing = createVideoProcessingModule({ store: db, config });
  const videoAnalysis = createVideoAnalysisModule({
    store: db,
    config,
    videoProcessingModule: videoProcessing
  });
  const dadi = createDadiDictionaryModule({ store: db, config });
  const gestures = createGestureIntelligenceModule({ store: db });
  const twin = createCookingTwinModule({
    store: db,
    config,
    cookingDnaModule: cookingDna,
    sessionsModule: sessions
  });
  const rescue = createRecipeRescueModule({
    store: db,
    config,
    onRescueFeedback: (userId) => cookingDna.recompute(userId)
  });

  const ok = (data, statusCode = 200) => ({ statusCode, payload: { success: true, data } });
  const json = (req) => parseJsonBody(req, config.security.maxJsonBodyBytes);

  const routes = [
    // Preserved original working root endpoint
    compileRoute("GET", "/", async () => ({
      statusCode: 200,
      payload: {
        success: true,
        message: "Andaaz Se API is running!",
        project: config.project,
        version: config.version
      }
    })),

    compileRoute("GET", "/health", async () => ok({
      status: "ok",
      project: config.project,
      version: config.version,
      environment: config.nodeEnv,
      storageBackend: db.backend,
      infrastructure: {
        region: config.aws.region,
        dynamoTable: config.aws.dynamoTable,
        keySchema: { partitionKey: config.aws.pkAttr, sortKey: config.aws.skAttr },
        s3Bucket: config.aws.s3Bucket,
        lambdaFunction: config.aws.lambdaFunction,
        apiGateway: config.aws.apiGateway
      },
      timestamp: new Date().toISOString()
    })),

    // Authentication & profile
    compileRoute("POST", "/auth/register", async ({ req }) => ok(await auth.register(json(req)), 201)),
    compileRoute("POST", "/auth/login", async ({ req }) => ok(await auth.login(json(req)))),
    compileRoute("POST", "/auth/refresh", async ({ req }) => ok(await auth.refresh(json(req)))),
    compileRoute("GET", "/auth/me", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await auth.getProfile(user.userId));
    }),
    compileRoute("PATCH", "/auth/me", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await auth.updateProfile(user.userId, json(req)));
    }),

    // Recipe management
    compileRoute("GET", "/recipes", async ({ req }) => {
      const user = optionalAuth(req, config);
      return ok(await recipes.list(user, req.query));
    }),
    compileRoute("POST", "/recipes", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await recipes.create(user, json(req)), 201);
    }),
    compileRoute("POST", "/recipes/:recipeId/scale", async ({ req, params }) => {
      const user = optionalAuth(req, config);
      return ok(await recipes.scale(params.recipeId, user, json(req)));
    }),
    compileRoute("GET", "/recipes/:recipeId", async ({ req, params }) => {
      const user = optionalAuth(req, config);
      return ok(await recipes.getById(params.recipeId, user, req.query));
    }),
    compileRoute("PUT", "/recipes/:recipeId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await recipes.update(params.recipeId, user, json(req)));
    }),
    compileRoute("PATCH", "/recipes/:recipeId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await recipes.update(params.recipeId, user, json(req)));
    }),
    compileRoute("DELETE", "/recipes/:recipeId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await recipes.remove(params.recipeId, user));
    }),

    // Cooking session management
    compileRoute("GET", "/sessions", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await sessions.list(user, req.query));
    }),
    compileRoute("POST", "/sessions", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await sessions.start(user, json(req)), 201);
    }),
    compileRoute("GET", "/sessions/:sessionId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await sessions.getById(params.sessionId, user));
    }),
    compileRoute("PATCH", "/sessions/:sessionId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await sessions.update(params.sessionId, user, json(req)));
    }),
    compileRoute("POST", "/sessions/:sessionId/pause", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await sessions.pause(params.sessionId, user));
    }),
    compileRoute("POST", "/sessions/:sessionId/resume", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await sessions.resume(params.sessionId, user));
    }),
    compileRoute("POST", "/sessions/:sessionId/complete", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await sessions.complete(params.sessionId, user, json(req)));
    }),
    compileRoute("DELETE", "/sessions/:sessionId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await sessions.remove(params.sessionId, user));
    }),

    // Cooking stage tracking
    compileRoute("GET", "/sessions/:sessionId/stages", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await stages.list(params.sessionId, user));
    }),
    compileRoute("POST", "/sessions/:sessionId/stages", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await stages.add(params.sessionId, user, json(req)), 201);
    }),
    compileRoute("PATCH", "/sessions/:sessionId/stages/:stageId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await stages.update(params.sessionId, params.stageId, user, json(req)));
    }),
    compileRoute("DELETE", "/sessions/:sessionId/stages/:stageId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await stages.remove(params.sessionId, params.stageId, user));
    }),

    // Evidence frames, multimodal observations & unified Evidence Timeline
    compileRoute("GET", "/sessions/:sessionId/timeline", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await frames.timeline(params.sessionId, user));
    }),
    compileRoute("POST", "/sessions/:sessionId/observations", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await multimodal.record(params.sessionId, user, json(req)), 201);
    }),
    compileRoute("GET", "/sessions/:sessionId/observations", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await multimodal.list(params.sessionId, user, req.query));
    }),
    compileRoute("GET", "/sessions/:sessionId/frames", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await frames.list(params.sessionId, user, req.query));
    }),
    compileRoute("POST", "/sessions/:sessionId/frames", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await frames.create(params.sessionId, user, json(req)), 201);
    }),
    compileRoute("PATCH", "/sessions/:sessionId/frames/:frameId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await frames.update(params.sessionId, params.frameId, user, json(req)));
    }),
    compileRoute("DELETE", "/sessions/:sessionId/frames/:frameId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await frames.remove(params.sessionId, params.frameId, user));
    }),

    // Video and image uploads
    compileRoute("POST", "/media/upload-url", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await media.requestUploadUrl(user, json(req), req.baseUrl), 201);
    }),
    compileRoute("POST", "/media/prepare-image", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await media.prepareImageUpload(user, json(req), req.baseUrl), 201);
    }),
    compileRoute("POST", "/media/prepare-video", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await media.prepareVideoUpload(user, json(req), req.baseUrl), 201);
    }),
    compileRoute("GET", "/media", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await media.list(user, req.query));
    }),
    compileRoute("PUT", "/media/local-upload/:mediaId", async ({ req, params }) => {
      const result = await media.handleLocalUpload(
        params.mediaId,
        req.query.token || "",
        req.rawBody,
        req.isBase64Encoded,
        req.headers["content-type"] || ""
      );
      return ok(result);
    }),
    compileRoute("GET", "/media/local-download/:mediaId", async ({ req, params }) => {
      const file = await media.handleLocalDownload(params.mediaId, req.query.token || "");
      return { rawResponse: binaryResponse(200, file.buffer, file.mimeType) };
    }),
    compileRoute("GET", "/media/local-asset", async ({ req }) => {
      const file = await videoProcessing.handleLocalAssetDownload(req.query.token || "");
      return { rawResponse: binaryResponse(200, file.buffer, file.mimeType) };
    }),
    compileRoute("POST", "/media/:mediaId/process", async ({ req, params }) => {
      const user = requireAuth(req, config);
      const job = await videoProcessing.enqueueProcessing(params.mediaId, user, json(req), req.baseUrl);
      const code = job.status === "completed" || job.reusedExisting ? 200 : 202;
      return ok(job, code);
    }),
    compileRoute("GET", "/media/:mediaId/frames", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await videoProcessing.listVideoFrames(params.mediaId, user, req.baseUrl));
    }),
    compileRoute("POST", "/media/:mediaId/analyze", async ({ req, params }) => {
      const user = requireAuth(req, config);
      const job = await videoAnalysis.enqueueAnalysis(params.mediaId, user, json(req));
      const code = job.status === "completed" || job.reusedExisting ? 200 : 202;
      return ok(job, code);
    }),
    compileRoute("GET", "/media/:mediaId/analysis", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await videoAnalysis.getMediaAnalysis(params.mediaId, user, req.baseUrl));
    }),
    compileRoute("POST", "/media/:mediaId/recipe-draft", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await videoAnalysis.generateRecipeDraft(params.mediaId, user, json(req), req.baseUrl));
    }),
    compileRoute("PATCH", "/media/:mediaId/observations/:observationId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await videoAnalysis.verifyObservation(params.mediaId, params.observationId, user, json(req)));
    }),
    compileRoute("GET", "/media/:mediaId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await media.getById(params.mediaId, user, req.baseUrl));
    }),
    compileRoute("POST", "/media/:mediaId/confirm", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await media.confirmUpload(params.mediaId, user, json(req)));
    }),
    compileRoute("DELETE", "/media/:mediaId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await media.remove(params.mediaId, user));
    }),

    // Video processing & AI vision jobs
    compileRoute("GET", "/video-jobs", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await videoProcessing.listJobs(user, req.query));
    }),
    compileRoute("GET", "/video-jobs/:jobId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await videoProcessing.getJob(params.jobId, user, req.baseUrl));
    }),
    compileRoute("GET", "/ai/providers", async () => ok(await videoAnalysis.listProviders())),
    compileRoute("GET", "/ai-jobs", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await videoAnalysis.listJobs(user, req.query));
    }),
    compileRoute("GET", "/ai-jobs/:jobId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      const lightweight = req.query.lightweight === "1" || req.query.lightweight === "true";
      return ok(await videoAnalysis.getJob(params.jobId, user, req.baseUrl, { lightweight }));
    }),

    // Dadi Dictionary
    compileRoute("GET", "/dadi-dictionary", async ({ req }) => {
      const user = optionalAuth(req, config);
      return ok(await dadi.list(user, req.query));
    }),
    compileRoute("GET", "/dadi-dictionary/lookup", async ({ req }) => {
      const user = optionalAuth(req, config);
      return ok(await dadi.lookup(req.query.q, user));
    }),
    compileRoute("GET", "/dadi-dictionary/:termId", async ({ req, params }) => {
      const user = optionalAuth(req, config);
      return ok(await dadi.getById(params.termId, user));
    }),
    compileRoute("POST", "/dadi-dictionary", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await dadi.create(user, json(req)), 201);
    }),
    compileRoute("DELETE", "/dadi-dictionary/:termId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await dadi.remove(params.termId, user));
    }),

    // Gesture-to-Quantity & Stage Recognition Intelligence
    compileRoute("GET", "/intelligence/gestures", async () => ok(gestures.listCatalog())),
    compileRoute("POST", "/intelligence/gesture-to-quantity", async ({ req }) => {
      const user = optionalAuth(req, config);
      return ok(await gestures.convert(json(req), user));
    }),
    compileRoute("GET", "/intelligence/stage-models", async () => ok(stageRecognition.listModels())),
    compileRoute("POST", "/intelligence/recognize-stage", async ({ req }) => ok(stageRecognition.recognize(json(req)))),

    // Cooking DNA
    compileRoute("GET", "/cooking-dna", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await cookingDna.get(user.userId));
    }),
    compileRoute("PATCH", "/cooking-dna", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await cookingDna.updatePreferences(user.userId, json(req)));
    }),
    compileRoute("POST", "/cooking-dna/recompute", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await cookingDna.recompute(user.userId));
    }),
    compileRoute("POST", "/cooking-dna/calibration", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await cookingDna.calibrateGesture(user.userId, json(req)));
    }),

    // Personal Cooking Twin (adaptation, prediction, reference patterns, cross-cook comparison)
    compileRoute("GET", "/cooking-twin/summary", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await twin.summary(user));
    }),
    compileRoute("POST", "/cooking-twin/adapt", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await twin.adapt(user, json(req)));
    }),
    compileRoute("POST", "/cooking-twin/predict", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await twin.predict(user, json(req)));
    }),
    compileRoute("POST", "/cooking-twin/reference-patterns", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await twin.createReferencePattern(user, json(req)), 201);
    }),
    compileRoute("GET", "/cooking-twin/reference-patterns", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await twin.listReferencePatterns(user, req.query));
    }),
    compileRoute("GET", "/cooking-twin/reference-patterns/:patternId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await twin.getReferencePattern(params.patternId, user));
    }),
    compileRoute("DELETE", "/cooking-twin/reference-patterns/:patternId", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await twin.deleteReferencePattern(params.patternId, user));
    }),
    compileRoute("POST", "/cooking-twin/compare", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await twin.compareSession(user, json(req)));
    }),

    // Recipe Rescue
    compileRoute("GET", "/rescue/problems", async () => ok(rescue.listProblems())),
    compileRoute("POST", "/rescue/diagnose", async ({ req }) => {
      const user = optionalAuth(req, config);
      return ok(await rescue.diagnose(json(req), user), user ? 201 : 200);
    }),
    compileRoute("GET", "/rescue/history", async ({ req }) => {
      const user = requireAuth(req, config);
      return ok(await rescue.history(user, req.query));
    }),
    compileRoute("POST", "/rescue/:rescueId/feedback", async ({ req, params }) => {
      const user = requireAuth(req, config);
      return ok(await rescue.submitFeedback(params.rescueId, user, json(req)));
    })
  ];

  async function handler(event = {}, context = null) {
    const req = normalizeEvent(event, context);
    req.path = stripStagePrefix(req.path, event.requestContext?.stage);
    const cors = corsHeaders(req.headers.origin, config.security.corsOrigin);
    const baseHeaders = { ...cors, "X-Request-Id": req.requestId };

    if (req.method === "OPTIONS") {
      return { statusCode: 204, headers: baseHeaders, body: "" };
    }

    try {
      const rateInfo = rateLimiter.check(`${req.ip}`);
      baseHeaders["X-RateLimit-Limit"] = String(rateInfo.limit);
      baseHeaders["X-RateLimit-Remaining"] = String(rateInfo.remaining);

      for (const route of routes) {
        if (route.method !== req.method) continue;
        const match = route.regex.exec(req.path);
        if (!match) continue;

        const params = {};
        try {
          route.paramNames.forEach((name, idx) => {
            params[name] = decodeURIComponent(match[idx + 1]);
          });
        } catch {
          throw new ValidationError("Malformed URL path encoding");
        }

        const result = await route.fn({ req, params });
        if (result.rawResponse) {
          return {
            ...result.rawResponse,
            headers: { ...baseHeaders, ...result.rawResponse.headers }
          };
        }
        return jsonResponse(result.statusCode || 200, result.payload, baseHeaders);
      }

      throw new NotFoundError(`Route not found: ${req.method} ${req.path}`);
    } catch (err) {
      if (err instanceof AppError) {
        const extra = err.retryAfterSec
          ? { ...baseHeaders, "Retry-After": String(err.retryAfterSec) }
          : baseHeaders;
        return jsonResponse(err.statusCode, formatErrorBody(err, req.requestId), extra);
      }

      logger.error(
        JSON.stringify({
          level: "error",
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          message: err?.message || "Unhandled error"
        })
      );
      return jsonResponse(500, formatErrorBody(err, req.requestId), baseHeaders);
    }
  }

  return { handler, store: db, config, rateLimiter };
}

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND_ROOT = path.dirname(fileURLToPath(import.meta.url));
const EXISTING_DEMO_VIDEO_PATH = path.resolve(
  FRONTEND_ROOT,
  "..",
  ".local-storage",
  "users",
  "usr_3cb72412e5bd49a7",
  "videos",
  "med_5734894af9624a.mp4"
);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4"
};

export function buildRuntimeConfigJs(env = process.env) {
  const publicConfig = {
    DEFAULT_BACKEND_MODE: env.DEFAULT_BACKEND_MODE || "aws",
    LOCAL_API_BASE_URL: env.LOCAL_API_BASE_URL || "http://127.0.0.1:3000",
    AWS_API_BASE_URL: env.AWS_API_BASE_URL || "https://9e4nm2z6p8.execute-api.us-east-1.amazonaws.com"
  };
  return `window.__ANDAAZ_CONFIG__ = ${JSON.stringify(publicConfig)};\n`;
}

export function createFrontendServer({ rootDir = FRONTEND_ROOT, env = process.env } = {}) {
  const resolvedRoot = path.resolve(rootDir);

  function handleFrontendHttp(req, res) {
    const rawUrl = String(req.url || "/");
    if (rawUrl.includes("..") || /%2e%2e/i.test(rawUrl)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    const url = new URL(rawUrl, `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === "/config.js") {
      res.writeHead(200, {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      res.end(buildRuntimeConfigJs(env));
      return;
    }

    // Read-only stream of the existing project cooking video for Judge Demo Mode (supports Range seeking).
    if (pathname === "/demo-assets/cooking-twin-demo.mp4") {
      if (!fs.existsSync(EXISTING_DEMO_VIDEO_PATH)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Demo video asset not found");
        return;
      }
      const stat = fs.statSync(EXISTING_DEMO_VIDEO_PATH);
      const total = stat.size;
      const range = req.headers.range;
      const baseHeaders = {
        "Content-Type": "video/mp4",
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff"
      };
      if (range && /^bytes=\d*-\d*$/i.test(String(range).trim())) {
        const [startStr, endStr] = String(range).replace(/^bytes=/i, "").split("-");
        const start = startStr ? Math.min(total - 1, Number.parseInt(startStr, 10)) : 0;
        const end = endStr ? Math.min(total - 1, Number.parseInt(endStr, 10)) : total - 1;
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start < 0) {
          res.writeHead(416, { "Content-Range": `bytes */${total}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          ...baseHeaders,
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": String(end - start + 1)
        });
        fs.createReadStream(EXISTING_DEMO_VIDEO_PATH, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { ...baseHeaders, "Content-Length": String(total) });
      fs.createReadStream(EXISTING_DEMO_VIDEO_PATH).pipe(res);
      return;
    }

    const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const target = path.resolve(resolvedRoot, relPath);

    // Block path traversal and non-public files
    if (!target.startsWith(resolvedRoot + path.sep) || relPath.startsWith(".") || relPath.startsWith("test/")) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer"
    });
    res.end(fs.readFileSync(target));
  }

  const server = http.createServer(handleFrontendHttp);
  return { server, handleFrontendHttp };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number.parseInt(process.env.FRONTEND_PORT || "5173", 10) || 5173;
  const { server } = createFrontendServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`Andaaz Se Frontend listening on http://127.0.0.1:${port}`);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

import http from "node:http";
import { createApp } from "./app.mjs";
import { loadConfig } from "./config.mjs";

export function createLocalServer({ config = loadConfig(), store = null } = {}) {
  const app = createApp({ config, store });

  async function handleNodeHttp(req, res) {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const chunks = [];
      let totalBytes = 0;
      const maxAllowed = Math.max(config.security.maxUploadBytes, config.security.maxJsonBodyBytes) + 65536;

      for await (const chunk of req) {
        totalBytes += chunk.length;
        if (totalBytes > maxAllowed) {
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: false, error: { code: "PAYLOAD_TOO_LARGE", message: "Payload too large" } }));
          return;
        }
        chunks.push(chunk);
      }

      const rawBuf = chunks.length > 0 ? Buffer.concat(chunks) : null;
      const isBinary = Boolean(
        req.headers["content-type"] &&
        !req.headers["content-type"].toLowerCase().includes("application/json") &&
        !req.headers["content-type"].toLowerCase().startsWith("text/")
      );

      const queryStringParameters = {};
      for (const [k, v] of url.searchParams.entries()) {
        queryStringParameters[k] = v;
      }

      const event = {
        version: "2.0",
        rawPath: url.pathname,
        rawQueryString: url.search.slice(1),
        queryStringParameters,
        headers: req.headers,
        requestContext: {
          http: {
            method: req.method,
            path: url.pathname,
            sourceIp: req.socket?.remoteAddress || "127.0.0.1"
          }
        },
        body: rawBuf ? (isBinary ? rawBuf.toString("base64") : rawBuf.toString("utf8")) : null,
        isBase64Encoded: Boolean(rawBuf && isBinary)
      };

      const lambdaRes = await app.handler(event);
      res.writeHead(lambdaRes.statusCode || 200, lambdaRes.headers || {});
      if (lambdaRes.isBase64Encoded && lambdaRes.body) {
        res.end(Buffer.from(lambdaRes.body, "base64"));
      } else {
        res.end(lambdaRes.body || "");
      }
    } catch {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: { code: "INTERNAL_ERROR", message: "Local server error" } }));
    }
  }

  const server = http.createServer(handleNodeHttp);
  return { server, app, handleNodeHttp };
}

// Run standalone when invoked directly (`node src/server.mjs`)
if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const { server } = createLocalServer({ config });
  server.listen(config.port, "127.0.0.1", () => {
    console.log(
      `Andaaz Se API listening on http://127.0.0.1:${config.port} (backend=${config.storage.backend}, env=${config.nodeEnv})`
    );
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

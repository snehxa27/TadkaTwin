// Launches both the local Andaaz Se API (:3000) and Frontend (:5173) together with clean shutdown.
import { spawn } from "node:child_process";

const children = [
  spawn(process.execPath, ["--env-file-if-exists=.env", "src/server.mjs"], { stdio: "inherit" }),
  spawn(process.execPath, ["--env-file-if-exists=frontend/.env", "frontend/server.mjs"], { stdio: "inherit" })
];

function shutdown(signal = "SIGTERM") {
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

let exited = 0;
for (const child of children) {
  child.on("exit", (code) => {
    exited += 1;
    if (exited === 1) shutdown("SIGTERM");
    if (exited === children.length) process.exit(code || 0);
  });
}

import { createApp } from "./src/app.mjs";

const app = createApp();

export const handler = app.handler;
export { createApp };


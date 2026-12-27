// Spawned in its own process. Override the loaded .env before Next reads it.
import { resolve } from "node:path";
const [port, db] = process.argv.slice(2);
Object.assign(process.env, {
  APP_ORIGIN: "http://127.0.0.1:" + port,
  PORT: port,
  DATABASE_URL: " ",
  NEON_BRANCH_ID: "",
  RAILWAY_SERVICE_ID: "",
  BACKEND_ORIGIN: "",
  GOOGLE_GENERATIVE_AI_API_KEY: "",
  OPENROUTER_API_KEY: "",
  TWIGGY_DB: db,
  NEXT_TELEMETRY_DISABLED: "1",
});
if (!process.env.OPENAI_API_KEY?.trim() && !process.env.MCP_ONLY) {
  throw Error("Configure OPENAI_API_KEY to run the chat scenarios.");
}
process.argv = [
  process.execPath,
  resolve("node_modules/next/dist/bin/next"),
  "start",
  "-H",
  "127.0.0.1",
  "-p",
  port,
];
await import("next/dist/bin/next");

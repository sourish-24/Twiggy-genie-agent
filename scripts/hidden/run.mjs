import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { cases, evaluate } from "./harness.mjs";
import { report } from "./report.mjs";
import "./chat.mjs";
import "./mcp.mjs";
import "./samples.mjs";

const filters = process.argv.slice(2);
const matches = (c, f) =>
  c.group === f || c.id === f || (f === "mcp" && c.id.startsWith("P"));
const selected = cases.filter(
  (c) => !filters.length || filters.some((f) => matches(c, f)),
);
if (!selected.length || filters.some((f) => !cases.some((c) => matches(c, f))))
  throw Error("Use M4, M5, mcp, samples, or scenario IDs");
const workers = Number(process.env.SIM_WORKERS ?? 2);
if (!Number.isInteger(workers) || workers < 1 || workers > 8)
  throw Error("SIM_WORKERS must be 1–8");
const dir = await mkdtemp(join(tmpdir(), "twiggy-sim-"));
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const origin = "http://127.0.0.1:" + port;
const child = spawn(
  process.execPath,
  [
    "--env-file-if-exists=.env",
    "scripts/hidden/server.mjs",
    String(port),
    join(dir, "state.sqlite"),
  ],
  {
    stdio: "inherit",
    windowsHide: true,
    env: {
      ...process.env,
      MCP_ONLY: selected.every((c) => c.id.startsWith("P")) ? "1" : "",
    },
  },
);
const closed = once(child, "close");
process.once("SIGINT", () => {
  child.kill();
  process.exitCode = 130;
});
try {
  for (let i = 0; ; i++) {
    if (i > 100 || child.exitCode !== null)
      throw Error("Local server startup failed. Run npm run build first.");
    if (
      (
        await fetch(origin + "/api/health", {
          signal: AbortSignal.timeout(3000),
        }).catch(() => null)
      )?.ok
    )
      break;
    await wait(150);
  }
  const started = new Date().toISOString(),
    results = [];
  const queue = [...selected];
  let resumeAt = 0;
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (queue.length && !child.killed) {
        const c = queue.shift();
        // Keep subsequent independent cases out of a provider cooldown. Never
        // discard or retry the case that triggered it.
        while (!c.id.startsWith("P") && Date.now() < resumeAt)
          await wait(resumeAt - Date.now());
        const result = await evaluate(origin, c);
        for (const attempt of result.steps.flatMap((t) => t.attempts ?? [])) {
          if (attempt.error)
            resumeAt = Math.max(
              resumeAt,
              Date.now() +
                (["429", "402"].includes(attempt.error) ? 61000 : 5100),
            );
        }
        results.push(result);
        console.log(
          results.length + "/" + selected.length,
          result.id,
          result.status,
          result.reason ?? result.title,
        );
      }
    }),
  );
  results.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  const run = { started, workers, results };
  const path = "reports/hidden-" + started.replace(/[:.]/g, "-");
  await mkdir("reports", { recursive: true });
  await writeFile(path + ".json", JSON.stringify(run, null, 2) + "\n");
  await writeFile(path + ".md", report(run));
  console.log(
    path + ".md",
    results.filter((x) => x.status === "pass").length + "/" + results.length,
  );
  if (results.some((x) => x.status !== "pass")) process.exitCode = 1;
} finally {
  child.kill();
  await closed;
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}

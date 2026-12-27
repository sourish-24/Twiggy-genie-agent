import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const paths = process.argv.slice(2);
if (paths.length < 2)
  throw Error("Supply a baseline JSON and one or more candidate JSON files");
const runs = paths.map((path) => JSON.parse(readFileSync(path, "utf8")));
const [baseline, ...candidates] = runs;
const signature = (r) =>
  r.results.map(({ id, group, title, profile }) => ({
    id,
    group,
    title,
    profile,
  }));
assert.equal(
  new Set(runs.map((r) => r.started)).size,
  runs.length,
  "Repeated run",
);
const attempts = (r) =>
  r.results.flatMap((x) => x.steps.flatMap((t) => t.attempts ?? []));
const models = (r) =>
  [...new Set(attempts(r).map((a) => a.provider + "/" + a.model))].sort();
for (const r of candidates) {
  assert.deepEqual(
    signature(r),
    signature(baseline),
    "Scenario sets or profiles differ",
  );
  assert.deepEqual(models(r), models(baseline), "Model mismatch");
  assert.equal(r.workers, baseline.workers, "Worker count mismatch");
}
const passes = (rows) => rows.filter((x) => x.status === "pass").length;
const summary = (rows) => passes(rows) + "/" + rows.length;
const compare = baseline.results.map((x, i) => ({
  ...x,
  outcomes: candidates.map((r) => r.results[i].status),
}));
const stable = compare.filter((x) => x.outcomes.every((s) => s === "pass"));
const changed = compare.filter(
  (x) => x.status !== "pass" || x.outcomes.some((s) => s !== "pass"),
);
const all = candidates.flatMap((r) => r.results);
const avg = (xs) => (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(0);
const chat = (r) =>
  r.results
    .flatMap((x) => x.steps.filter((t) => t.message).map((t) => t.ms))
    .sort((a, b) => a - b);
const cost = (r) =>
  attempts(r).reduce(
    (v, a) => v + ((a.input ?? 0) + 5 * (a.output ?? 0)) / 1e7,
    0,
  );
const table = (name, fn) =>
  console.log("| " + [name, ...runs.map(fn)].join(" | ") + " |");
console.log("# Ordering simulator consistency\n");
console.log(
  "**" +
    summary(all) +
    "** candidate cases passed (" +
    ((100 * passes(all)) / all.length).toFixed(2) +
    "%). " +
    stable.length +
    " of " +
    compare.length +
    " scenarios passed every candidate run.\n",
);
console.log(
  "All runs used " +
    models(baseline).join(", ") +
    ", " +
    baseline.workers +
    " workers and matching case IDs, descriptions and profiles. Each run used its own temporary SQLite database. The baseline is excluded from the candidate totals.\n",
);
console.log(
  "| Measure | " +
    paths
      .map((p) => "[" + basename(p, ".json") + "](" + basename(p) + ")")
      .join(" | ") +
    " |",
);
console.log("|---|" + "---:|".repeat(runs.length));
for (const [label, p] of [
  ["M4 chat", "C"],
  ["M5 chat", "G"],
  ["M5 MCP", "P"],
  ["M6 supplied intents", "S"],
])
  table(label, (r) => summary(r.results.filter((x) => x.id.startsWith(p))));
table("Custom total", (r) =>
  summary(r.results.filter((x) => x.group !== "samples")),
);
table("All cases", (r) => summary(r.results));
table(
  "Constraint breaches",
  (r) => r.results.filter((x) => x.status === "constraint").length,
);
table(
  "Interrupted cases",
  (r) => r.results.filter((x) => x.status === "error").length,
);
table("Model attempts", (r) => attempts(r).length);
table("Failed attempts", (r) => attempts(r).filter((a) => a.error).length);
table("Mean chat ms", (r) => avg(chat(r)));
table("P95 chat ms", (r) => chat(r)[Math.ceil(chat(r).length * 0.95) - 1]);
if (models(baseline).join() === "OpenAI/gpt-6-luna") {
  table("Estimated USD", (r) => "$" + cost(r).toFixed(6));
  table("Estimated INR", (r) => "₹" + (92 * cost(r)).toFixed(2));
  const total = candidates.reduce((s, r) => s + cost(r), 0);
  console.log(
    "\nCandidate usage totals $" +
      total.toFixed(6) +
      " (₹" +
      (total * 92).toFixed(2) +
      ") at ₹92 per USD. Assumes $0.10 input and $0.50 output per million tokens. Excludes missing usage, caching and infrastructure. Timing covers chat calls only.\n",
  );
}
console.log("## Cases that missed at least once, including the baseline\n");
console.log(
  "| ID | Scenario | Baseline | " +
    candidates.map((_, i) => "Run " + (i + 1)).join(" | ") +
    " |",
);
console.log("|---|---|---|" + "---|".repeat(candidates.length));
for (const x of changed)
  console.log(
    "| " + [x.id, x.title, x.status, ...x.outcomes].join(" | ") + " |",
  );
for (const [i, r] of candidates.entries())
  for (const x of r.results.filter((x) => x.status !== "pass"))
    console.log(
      "\n- Run " +
        (i + 1) +
        " · " +
        x.id +
        " · " +
        x.reason +
        " · " +
        (x.steps.at(-1)?.answer ?? "No chat reply"),
    );

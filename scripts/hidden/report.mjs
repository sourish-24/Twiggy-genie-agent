const mean = (xs) =>
  xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : 0;
const escape = (s) => String(s).replaceAll("|", "\\|").replaceAll("\n", " ");
export function report({ started, workers, results }) {
  const lines = [
    "# Twiggy ordering simulation",
    "",
    started +
      " · local production build · fresh SQLite · " +
      workers +
      " workers",
    "",
    "| Suite | Pass | Success | Task misses | Constraint breaches | Errors | Tools/case | Mean case ms | Mean chat ms | P95 chat ms |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const [group, rows] of [
    ["M4 chat", results.filter((x) => x.group === "M4")],
    ["M5 chat", results.filter((x) => x.id.startsWith("G"))],
    ["M5 direct MCP", results.filter((x) => x.id.startsWith("P"))],
    ["Custom total", results.filter((x) => x.group !== "samples")],
    ["M6 samples", results.filter((x) => x.group === "samples")],
  ]) {
    if (!rows.length) continue;
    const n = (status) => rows.filter((x) => x.status === status).length;
    const chat = rows
      .flatMap((x) => x.steps.filter((t) => t.message).map((t) => t.ms))
      .sort((a, b) => a - b);
    lines.push(
      "| " +
        [
          group,
          n("pass") + "/" + rows.length,
          ((100 * n("pass")) / rows.length).toFixed(1) + "%",
          n("task"),
          n("constraint"),
          n("error"),
          mean(
            rows.map((x) =>
              x.steps.reduce((a, t) => a + (t.tools?.length ?? 1), 0),
            ),
          ),
          mean(rows.map((x) => x.steps.reduce((a, t) => a + t.ms, 0))),
          mean(chat),
          chat[Math.ceil(0.95 * chat.length) - 1] ?? "—",
        ].join(" | ") +
        " |",
    );
  }
  lines.push(
    "",
    "Timing covers chat responses and direct MCP calls, excluding setup and state checks. Each case stops at its first failed check. Task misses and constraint breaches are counted separately. A pass can mean a correct refusal, clarification or no-match. Custom total combines M4 and M5. The supplied intents are scored separately.",
    "",
  );
  const attempts = results.flatMap((r) =>
    r.steps.flatMap((t) => t.attempts ?? []),
  );
  for (const model of new Set(
    attempts.map((x) => x.provider + "/" + x.model),
  )) {
    const all = attempts.filter((x) => x.provider + "/" + x.model === model);
    const measured = all.filter((x) => x.input != null && x.output != null);
    const input = measured.reduce((n, t) => n + t.input, 0),
      output = measured.reduce((n, t) => n + t.output, 0);
    const cost =
      model === "OpenAI/gpt-6-luna" && measured.length
        ? "$" + ((input * 0.1 + output * 0.5) / 1e6).toFixed(6)
        : "unpriced";
    lines.push(
      "- " +
        model +
        " · " +
        all.length +
        " attempts · " +
        all.filter((t) => t.error).length +
        " failed · " +
        (all.length - measured.length) +
        " missing usage · " +
        input +
        " input and " +
        output +
        " output tokens · " +
        cost +
        " estimated for measured usage",
    );
  }
  lines.push(
    "",
    "[Standard GPT-6 Luna rates](https://developers.openai.com/api/docs/models/gpt-6-luna) assumed at $0.10 input and $0.50 output per million tokens. Excludes cache adjustments, unreported usage and other models.",
    "",
    "## Failures",
    "",
    "| ID | Scenario | Type | First failed check | Last response |",
    "|---|---|---|---|---|",
  );
  for (const row of results.filter((x) => x.status !== "pass"))
    lines.push(
      "| " +
        [
          row.id,
          row.title,
          row.status,
          row.reason,
          row.steps.at(-1)?.answer ?? row.steps.at(-1)?.error ?? "—",
        ]
          .map(escape)
          .join(" | ") +
        " |",
    );
  const failed = results.filter((x) => x.status !== "pass");
  if (failed.length)
    lines.push(
      "",
      "Rerun only the failures with `npm run eval:hidden -- " +
        failed.map((x) => x.id).join(" ") +
        "`.",
    );
  lines.push(
    "",
    "## All cases",
    "",
    "| ID | Scenario | Outcome |",
    "|---|---|---|",
  );
  for (const row of results)
    lines.push(
      "| " + [row.id, row.title, row.status].map(escape).join(" | ") + " |",
    );
  return lines.join("\n") + "\n";
}

import { providers, interpret } from "../lib/models";
async function check() {
  const available = providers();
  if (!available.length) throw Error("No configured providers");
  await Promise.all(
    available.map(async (provider) => {
      const start = Date.now();
      const label = provider.name + " " + provider.model.modelId;
      try {
        const { value, usage } = await interpret(
          provider,
          JSON.stringify({ message: "Order two dosas under 500 rupees" }),
        );
        console.log(
          label,
          value.tasks[0].action,
          value.tasks[0].quantity,
          usage.inputTokens,
          usage.outputTokens,
          Date.now() - start + "ms",
        );
        if (value.tasks[0].action !== "add" || value.tasks[0].quantity !== 2)
          process.exitCode = 1;
      } catch (e: any) {
        const error = e.lastError ?? e;
        console.log(
          label,
          error.statusCode || error.name,
          error.cause?.code ?? "",
          Date.now() - start + "ms",
        );
        process.exitCode = 1;
      }
    }),
  );
}
check();

import { defineRailway, github, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "Twiggy-genie-agent";
export default defineRailway(() => {
  const TwiggyGenieAgent = service("Twiggy-genie-agent", {
    source: github("sourish-24/Twiggy-genie-agent", { branch: "main", checkSuites: false }),
    build: { buildCommand: "pnpm run build", buildEnvironment: "V3", builder: "RAILPACK" },
    start: "pnpm start --hostname 0.0.0.0",
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    replicas: { "asia-southeast1-eqsg3a": 1 },
    networking: { privateNetworkEndpoint: "twiggy-genie-agent" },
  });

  return project("lively-courtesy", {
    variables: { managed: false },
    resources: [TwiggyGenieAgent],
  });
});

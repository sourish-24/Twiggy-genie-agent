const backend = process.env.BACKEND_ORIGIN?.trim();
if (process.env.VERCEL && !backend) throw Error("Set BACKEND_ORIGIN on Vercel");
if (backend) {
  const url = new URL(backend);
  if (url.origin !== backend || (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname) && !process.env.VERCEL)))
    throw Error("BACKEND_ORIGIN must be an HTTPS origin without a trailing slash");
}

export default {
  devIndicators: false,
  serverExternalPackages: ["postgres", "@modelcontextprotocol/sdk"],
  // UI pages and layouts use .tsx. API and MCP handlers use .ts.
  ...(backend && {
    pageExtensions: ["tsx", "jsx"],
    async rewrites() {
      return [
        { source: "/api/:path*", destination: backend + "/api/:path*" },
        { source: "/mcp", destination: backend + "/mcp" },
      ];
    },
  }),
};

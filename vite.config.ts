import process from "node:process";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";

const reportUnavailable = (service: string): NonNullable<ProxyOptions["configure"]> => proxy => {
  proxy.on("error", (_error, _request, response) => {
    if ("writeHead" in response && !response.headersSent && !response.writableEnded) {
      response.writeHead(502, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: `The ${service} is not running. Restart npm run dev.` }));
    }
  });
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ["VITE_CASE_API_PROXY", "AVELIOS_CASE_API_URL", "PORT"]);
  const caseApi = env.VITE_CASE_API_PROXY || env.AVELIOS_CASE_API_URL || "http://127.0.0.1:8000";

  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5173,
      watch: { ignored: ["**/.local-voice/**", "**/.local-models/**", "**/logs/**"] },
      fs: {
        deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.local-voice/**", "**/.local-models/**", "**/*.gguf",
          "**/backend/cases/**", "**/backend/patients/**", "**/backend/landmarks/**", "**/backend/results/**",
          "**/docs/eval/**", "**/logs/**", "**/*.sqlite3*"],
      },
      proxy: {
        "/case-api": { target: caseApi, changeOrigin: true, rewrite: path => path.replace(/^\/case-api/, ""), configure: reportUnavailable("case service") },
        "/api/v1": { target: caseApi, changeOrigin: true, configure: reportUnavailable("case service") },
        "/api": { target: `http://127.0.0.1:${env.PORT || 3001}`, changeOrigin: true, configure: reportUnavailable("voice server") },
      },
    },
  };
});

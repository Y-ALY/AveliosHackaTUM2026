import process from "node:process";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ["VITE_CASE_API_PROXY", "AVELIOS_CASE_API_URL", "PORT"]);
  const caseApi = env.VITE_CASE_API_PROXY || env.AVELIOS_CASE_API_URL || "http://127.0.0.1:8000";

  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5173,
      fs: {
        deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.local-voice/**", "**/.local-models/**", "**/*.gguf",
          "**/backend/cases/**", "**/backend/landmarks/**", "**/docs/eval/**", "**/logs/**", "**/*.sqlite3*"],
      },
      proxy: {
        "/case-api": { target: caseApi, changeOrigin: true, rewrite: path => path.replace(/^\/case-api/, "") },
        "/api/v1": { target: caseApi, changeOrigin: true },
        "/api": { target: `http://127.0.0.1:${env.PORT || 3001}`, changeOrigin: true },
      },
    },
  };
});

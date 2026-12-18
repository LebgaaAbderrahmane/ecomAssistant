import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = env.VITE_API_PROXY_TARGET || "http://localhost:3000";

  const proxied = [
    "/auth",
    "/orders",
    "/products",
    "/whatsapp",
    "/store-connection",
    "/agent-config",
    "/uploads",
    "/customers",
    "/escalations",
    "/delivery",
    "/messages",
    "/billing",
    "/dashboard/summary",
    "/conversations",
    "/onboarding/status",
  ];

  return {
    plugins: [react()],
    server: {
      host: "0.0.0.0",
      port: Number(env.VITE_PORT || 5173),
      allowedHosts: true,
      proxy: Object.fromEntries(
        proxied.map((path) => [path, { target, changeOrigin: true }]),
      ),
    },
  };
});

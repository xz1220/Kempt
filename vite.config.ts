import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Web frontend lives in src/web, entry is index.html at repo root.
// During dev, /api is proxied to the Express server (KEMPT_API_PORT, default 8787).
const apiPort = process.env.KEMPT_API_PORT ?? "8787";
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      "/api": `http://localhost:${apiPort}`,
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});

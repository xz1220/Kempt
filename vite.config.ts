import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Web frontend lives in src/web, entry is index.html at repo root.
// During dev, /api is proxied to the Express server on port 8787.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      "/api": "http://localhost:8787",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});

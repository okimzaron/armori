import { defineConfig } from "vite";

// Packs src/ytm/bridge.ts into one file, which the app adds to the YouTube Music page.
export default defineConfig({
  publicDir: false,
  build: {
    target: "es2022",
    outDir: "src-tauri/bridge",
    lib: { entry: "src/ytm/bridge.ts", formats: ["iife"], name: "ytmBridge", fileName: () => "ytm_bridge.js" },
  },
});

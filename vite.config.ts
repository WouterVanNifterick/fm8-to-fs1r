// FM8 to FS1R, by Wouter van Nifterick
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // The page lies in a folder of github.io: every address is relative.
  base: "./",
  plugins: [react()],
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});

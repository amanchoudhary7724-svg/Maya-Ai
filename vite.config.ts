import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createImportArchitectureOnWarn } from "./src/build/importArchitectureWarnings";

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "."),
      },
    },
    build: {
      rollupOptions: {
        onwarn: createImportArchitectureOnWarn(),
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/@google/genai")) return "gemini";
            if (
              id.includes("node_modules/react/") ||
              id.includes("node_modules/react-dom/") ||
              id.includes("node_modules/scheduler/")
            ) {
              return "react";
            }
            if (id.includes("node_modules/lucide-react/")) return "icons";
            return undefined;
          },
        },
      },
    },
    server: {
      port: 3000,
      host: "0.0.0.0",
    },
  };
});
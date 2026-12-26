import { defineConfig } from "vite";

// Relative paths, so the built site works from any folder on GitHub Pages.
export default defineConfig({ base: "./", build: { target: "es2023" } });

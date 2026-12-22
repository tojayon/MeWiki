import { defineConfig } from "@playwright/test";
import path from "node:path";

const outDir = process.env.MEWIKI_BLOCK_BASELINE === "1" ? ".mewiki/block-speed/baseline" : "dist";

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["block-edit-performance.spec.ts", "long-markdown-editing.spec.ts"],
  timeout: 120_000,
  workers: 1,
  outputDir: ".mewiki/block-speed/test-results",
  use: { baseURL: "http://127.0.0.1:5283", channel: "msedge", headless: true, locale: "zh-CN", viewport: { width: 1440, height: 960 } },
  webServer: {
    timeout: 180_000,
    command: `node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 5283 --strictPort --outDir ${outDir}`,
    url: "http://127.0.0.1:5283",
    env: { MEWIKI_RESEARCH_SETTINGS: path.resolve(".mewiki/block-speed/settings.json") },
    reuseExistingServer: false,
  },
});

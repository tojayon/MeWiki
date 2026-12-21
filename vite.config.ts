import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { pdfResourcesPlugin } from "./server/pdfResourcesPlugin.ts";
import { localServicePlugins } from './server/localServicePlugins.ts';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

export default defineConfig({
  define: { "import.meta.env.MEWIKI_APP_VERSION": JSON.stringify(JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version) },
  plugins: [react(), pdfResourcesPlugin(), ...localServicePlugins()],
  server: { host: "127.0.0.1", port: 5280, strictPort: true },
  preview: { host: "127.0.0.1", port: 5280, strictPort: true },
  optimizeDeps: { include: ["ajv/dist/2020", "fflate", "read-excel-file/browser"] },
  build: { rolldownOptions: {
    preserveEntrySignatures: 'strict',
    input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), reference: fileURLToPath(new URL('./reference.html', import.meta.url)), legacyExport: fileURLToPath(new URL('./src/integrations/legacyBrowserExport.ts', import.meta.url)) },
    output: { entryFileNames: chunk => chunk.name === 'legacyExport' ? 'integration/legacy-export.js' : 'assets/[name]-[hash].js' },
  } },
});

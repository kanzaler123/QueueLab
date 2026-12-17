import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith("/apps/web/index.html") || id.endsWith("/lodash/toString.js") || id === "\0commonjsHelpers.js") return "index";
        },
      },
    },
  },
  plugins: [{
    name: "preload-forge-bridge",
    apply: "build",
    transformIndexHtml(_, { bundle }) {
      const chunks = Object.values(bundle ?? {}).filter(chunk => chunk.type === "chunk");
      const bridge = chunks.find(chunk => chunk.moduleIds.some(id => id.includes("/@forge/bridge/")));
      const main = chunks.find(chunk => chunk.moduleIds.some(id => id.endsWith("/src/main.tsx")));
      if (!bridge || !main) return;
      const first = [...bridge.imports, bridge.fileName];
      const files = new Set([...first, main.fileName, ...main.imports, ...main.viteMetadata!.importedCss]);
      return [...files].map(file => ({
        tag: "link", attrs: { ...(file.endsWith(".css") ? { rel: "preload", as: "style" } : { rel: "modulepreload" }),
          ...(first.includes(file) && { fetchpriority: "high" }), crossorigin: "", href: `./${file}` },
      }));
    },
  }],
  resolve: {
    alias: {
      util: fileURLToPath(new URL("./src/inspect.ts", import.meta.url)),
      assert: fileURLToPath(new URL("./src/assert.cjs", import.meta.url)),
    },
  },
});

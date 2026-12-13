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
      const bridge = Object.values(bundle ?? {}).find(chunk =>
        chunk.type === "chunk" && chunk.moduleIds.some(id => id.includes("/@forge/bridge/")));
      if (bridge?.type !== "chunk") return;
      return [bridge.fileName, ...bridge.imports].map(file => ({
        tag: "link", attrs: { rel: "modulepreload", crossorigin: "", href: `./${file}` },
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

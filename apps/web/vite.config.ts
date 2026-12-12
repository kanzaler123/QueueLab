import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    alias: {
      util: fileURLToPath(new URL("./src/inspect.ts", import.meta.url)),
      assert: fileURLToPath(new URL("./src/assert.cjs", import.meta.url)),
    },
  },
});

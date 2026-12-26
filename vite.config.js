import { defineConfig } from "vite";
import { resolve } from "node:path";
import web from "./config/targets/web.js";
import android from "./config/targets/android.js";
import test from "./config/targets/web-test.js";
export default defineConfig(({ mode }) => {
  const target = { web, android, "web-test": test }[mode];
  if (!target) throw Error("Unknown target: " + mode);
  return {
    base: target.base,
    publicDir: ".generated/public",
    resolve: {
      alias: {
        "@platform": resolve("src/platforms/" + target.adapter + ".js"),
      },
    },
    build: {
      outDir: "dist/" + mode,
      assetsInlineLimit: 0,
      target: "es2021",
      rollupOptions: {
        output: {
          entryFileNames: "js/[name]-[hash].js",
          chunkFileNames: "js/[name]-[hash].js",
          assetFileNames: "[ext]/[name]-[hash][extname]",
          manualChunks(id) {
            if (id.includes("/three/build/")) return "three";
          },
        },
      },
    },
  };
});

import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// 默认构建：dist/（Capacitor 打包用，图片为独立文件）
// single 模式：dist-single/lycheei.html（单文件网页版，全部内联）
export default defineConfig(({ mode }) => {
  if (mode === "single") {
    return {
      plugins: [viteSingleFile()],
      build: { target: "es2020", outDir: "dist-single", emptyOutDir: true, assetsInlineLimit: 100000000 }
    };
  }
  return { build: { target: "es2020" } };
});

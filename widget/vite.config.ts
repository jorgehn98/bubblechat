import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { compactCss, toShadowTokens } from "./src/styles/shadow-css";

const root = fileURLToPath(new URL(".", import.meta.url));
const tokensCss = fileURLToPath(new URL("../src/styles/tokens.css", import.meta.url));
const widgetCss = fileURLToPath(new URL("./src/styles/widget.css", import.meta.url));

const STYLES_ID = "virtual:bubblechat-styles";
const RESOLVED_STYLES_ID = `\0${STYLES_ID}`;

// The shadow root gets one <style>: the canonical tokens rescoped to :host plus the
// widget CSS, as a compact string. Built here so the tokens keep a single source.
// Also used by the widget project in the root vitest.config.ts.
export function bubblechatStyles(): Plugin {
  return {
    name: "bubblechat-styles",
    resolveId(id) {
      return id === STYLES_ID ? RESOLVED_STYLES_ID : undefined;
    },
    load(id) {
      if (id !== RESOLVED_STYLES_ID) return undefined;
      this.addWatchFile(tokensCss);
      this.addWatchFile(widgetCss);
      const css = toShadowTokens(readFileSync(tokensCss, "utf8")) + compactCss(readFileSync(widgetCss, "utf8"));
      return `export default ${JSON.stringify(css)};`;
    },
  };
}

// The widget is one self-contained IIFE served by the app as /widget.js.
export default defineConfig({
  root,
  publicDir: false,
  plugins: [bubblechatStyles()],
  oxc: {
    jsx: { runtime: "automatic", importSource: "preact" },
  },
  build: {
    outDir: fileURLToPath(new URL("../public", import.meta.url)),
    emptyOutDir: false,
    minify: true,
    sourcemap: false,
    lib: {
      entry: fileURLToPath(new URL("./src/main.ts", import.meta.url)),
      name: "BubbleChat",
      formats: ["iife"],
      fileName: () => "widget.js",
    },
  },
});

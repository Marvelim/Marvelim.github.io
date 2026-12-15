// Only ship the Markdown, math and instant-editing assets used by the site.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname } from "node:path";

function copy(source, name = source) {
  const target = "../../assets/lib/" + name;
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync("node_modules/" + source, target);
}
for (const file of [
  "marked/marked.min.js", "marked/LICENSE.md",
  "marked-katex-extension/lib/index.umd.js", "marked-katex-extension/LICENSE",
  "dompurify/dist/purify.min.js", "dompurify/LICENSE",
  "katex/LICENSE", "vditor/LICENSE", "diff-match-patch/LICENSE",
  "vditor/dist/index.min.js", "vditor/dist/index.css",
  "vditor/dist/js/i18n/en_US.js", "vditor/dist/js/icons/ant.js",
  "vditor/dist/js/lute/lute.min.js", "vditor/dist/css/content-theme/light.css"
]) copy(file);
for (const file of ["katex.min.css", "katex.min.js", "contrib/mhchem.min.js"]) {
  copy("katex/dist/" + file, "katex/" + file.split("/").pop());
}
for (const font of readdirSync("node_modules/katex/dist/fonts")) {
  if (font.endsWith(".woff2")) copy("katex/dist/fonts/" + font, "katex/fonts/" + font);
}

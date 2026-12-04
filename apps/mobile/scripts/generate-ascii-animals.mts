import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const mobileRoot = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const vendorRoot = NodePath.join(mobileRoot, "vendor", "ascii-animals");

// Inlines the vendored ASCII Animals page (kept byte-for-byte as upstream ships it) into one
// HTML string, so the WebView needs no file access. Only asset URLs and the host shim change.
export async function generateAsciiAnimalsHtml() {
  const read = (file: string) => NodeFSP.readFile(NodePath.join(vendorRoot, file), "utf8");
  const [html, css, script, host] = await Promise.all([
    read("newtab.html"),
    read("newtab.css"),
    read("newtab.js"),
    NodeFSP.readFile(
      NodePath.join(mobileRoot, "src", "features", "liquid-glass", "asciiAnimalsHost.browser.js"),
      "utf8",
    ),
  ]);
  let inlinedCss = css;
  for (const font of ["Geist-Variable.woff2", "GeistMono-Variable.woff2"]) {
    const bytes = await NodeFSP.readFile(NodePath.join(vendorRoot, "fonts", font));
    inlinedCss = inlinedCss.replace(
      `url("fonts/${font}")`,
      `url("data:font/woff2;base64,${bytes.toString("base64")}")`,
    );
  }
  // The app supplies its own chrome, so the page's search bar, picker, filter SVG, and Tweaks stay hidden.
  const hostCss =
    ".top-bar,.stage,.hint,.tweaks,svg{display:none!important}html,body{touch-action:none}#world,#bokeh{contain:strict}";
  const page = html
    .replace(
      '<link rel="stylesheet" href="newtab.css" />',
      () => `<style>${inlinedCss}\n${hostCss}</style>`,
    )
    .replace(
      '<script src="newtab.js"></script>',
      () => `<script>${host}</script>\n<script>${script}</script>`,
    );
  if (page === html || !page.includes("asciiAnimalsHost")) {
    throw new Error("ASCII Animals page layout changed; update generate-ascii-animals.mts.");
  }

  const root = NodePath.join(mobileRoot, ".generated", "ascii-animals");
  await NodeFSP.mkdir(root, { recursive: true });
  for (const [file, contents] of [
    ["index.js", `module.exports = ${JSON.stringify(page)};\n`],
    ["package.json", '{"main":"index.js"}\n'],
  ] as const) {
    const destination = NodePath.join(root, file);
    const previous = await NodeFSP.readFile(destination, "utf8").catch(() => null);
    if (previous !== contents) await NodeFSP.writeFile(destination, contents);
  }
}

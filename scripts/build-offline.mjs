import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
const target = "out/offline";
await mkdir(target, { recursive: true });
const compiled = await build({
  entryPoints: ["standalone/main.tsx"],
  bundle: true,
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
  jsx: "automatic",
  minify: true,
  target: ["chrome66", "safari15"],
  legalComments: "inline",
  charset: "utf8",
});
const js = compiled.outputFiles[0].text;
const css = await readFile("src/practice/app.css", "utf8");
const icon = await readFile("public/speech.svg", "utf8");
const head =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f6f8f5"><title>每日口才打卡</title>';
const body =
  '</head><body><div id="app"><p role="status" style="padding:24px">正在打开练习册… 如果长时间没有响应，请更新浏览器或 Android 系统 WebView 后重试。</p></div>';
const csp =
  '<meta http-equiv="Content-Security-Policy" content="default-src \x27none\x27; img-src data:; media-src blob:; style-src \x27unsafe-inline\x27; script-src \x27unsafe-inline\x27; connect-src \x27none\x27; base-uri \x27none\x27; form-action \x27none\x27">';
await writeFile(
  target + "/index.html",
  head +
    csp +
    '<link rel="icon" href="data:image/svg+xml,' +
    encodeURIComponent(icon) +
    '"><style>' +
    css +
    "</style>" +
    body +
    "<script>" +
    js.replace(/<\/script/gi, "<\\/script") +
    "</script></body></html>",
);
await writeFile(
  target + "/android.html",
  head +
    csp
      .replace("script-src 'unsafe-inline'", "script-src 'self'")
      .replace("style-src 'unsafe-inline'", "style-src 'self' 'unsafe-inline'") +
    '<link rel="icon" href="data:,"><link rel="stylesheet" href="studio.css">' +
    body +
    '<script src="studio.js"></script></body></html>',
);
await writeFile(target + "/studio.js", js);
await writeFile(target + "/studio.css", css);

// The installable guest app has a separate root. It has no login, API
// endpoint or account page in its asset list.
const site = "out/pwa";
await mkdir(site, { recursive: true });
const policy = csp
  .replace("script-src 'unsafe-inline'", "script-src 'self'")
  .replace("img-src data:", "img-src 'self' data:")
  .replace("style-src 'unsafe-inline'", "style-src 'self' 'unsafe-inline'")
  .replace("connect-src 'none'", "worker-src 'self'; manifest-src 'self'; connect-src 'self'");
const tags =
  '<link rel="manifest" href="./manifest.webmanifest"><link rel="apple-touch-icon" href="./apple-touch-icon.png"><link rel="icon" href="./icon-192.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="每日口才"><link rel="stylesheet" href="./studio.css">';
const page =
  head.replace("<html lang", '<html data-practice-pwa="1" lang') +
  policy +
  tags +
  body +
  '<script src="./studio.js"></script></body></html>';
const assets = {
  "index.html": page,
  "studio.js": js,
  "studio.css": css,
  "manifest.webmanifest": await readFile("standalone/manifest.webmanifest"),
  "apple-touch-icon.png": await readFile("standalone/icons/apple-touch-icon.png"),
  "icon-192.png": await readFile("standalone/icons/icon-192.png"),
  "icon-512.png": await readFile("standalone/icons/icon-512.png"),
};
const worker = await readFile("standalone/worker.js", "utf8");
const hash = createHash("sha256").update(worker);
const digests = {};
for (const [name, bytes] of Object.entries(assets)) {
  hash.update(name).update(bytes);
  digests[name] = createHash("sha256").update(bytes).digest("hex");
  await writeFile(site + "/" + name, bytes);
}
const version = hash.digest("hex").slice(0, 24);
const compiledWorker = worker
  .replace('"__PRACTICE_VERSION__"', JSON.stringify(version))
  .replace('"__PRACTICE_FILES__"', JSON.stringify(digests));
if (
  !compiledWorker.includes(version) ||
  !compiledWorker.includes(digests["studio.js"]) ||
  compiledWorker.includes("__PRACTICE_")
) {
  throw new Error("Unresolved offline asset manifest");
}
await writeFile(site + "/worker.js", compiledWorker);
console.log("Offline HTML, Android assets and installable static app", version);

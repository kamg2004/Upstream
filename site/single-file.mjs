// Packs the site and its data into one HTML file that opens with a double click,
// for looking at a version without a server: node single-file.mjs out.html
import { readFile, readdir, writeFile } from "node:fs/promises";
import { build } from "vite";

const { output } = await build({
  logLevel: "error",
  build: { write: false, assetsInlineLimit: () => true, cssCodeSplit: false, rolldownOptions: { output: { codeSplitting: false } } },
}).then((r) => (Array.isArray(r) ? r[0] : r));

const files = Object.fromEntries(output.map((f) => [f.fileName, f.type === "chunk" ? f.code : f.source]));
const text = (end) => Object.entries(files).filter(([n]) => n.endsWith(end)).map(([, s]) => String(s));

const data = {};
for (const file of await readdir("public/data", { recursive: true, withFileTypes: true }))
  if (file.isFile()) {
    const path = `${file.parentPath}/${file.name}`;
    data[path.replace(/^public\//, "")] = await readFile(path, "utf8");
  }

// Pages opened from disk can't fetch files, so the data is answered from memory.
const answer = `const files=${JSON.stringify(data)};const ask=window.fetch;window.fetch=(u,o)=>{const n=String(u).replace(/^\\.\\//,"");return n in files?Promise.resolve(new Response(files[n])):ask(u,o)};`;
// Nor can they load the map's worker script, so it travels inside the page.
const entry = output.find((f) => f.isEntry).code;
const worker = Object.keys(files).find((n) => n.includes("maplibre-gl-worker"));
const address = new RegExp(`""\\+new URL\\([^)]*${worker.split("/").pop()}[^)]*\\)\\.href|new URL\\([^)]*${worker.split("/").pop()}[^)]*\\)\\.href`);
if (!address.test(entry)) throw new Error("the map's worker is no longer referenced the way this script expects");
const code = entry.replace(address, () => `URL.createObjectURL(new Blob([${JSON.stringify(String(files[worker]))}],{type:"text/javascript"}))`);
const safe = (js) => js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");

const html = String(files["index.html"])
  .replace(/<script type="module"[^>]*><\/script>/, "")
  .replace(/<link rel="(stylesheet|icon|modulepreload)"[^>]*>/g, "")
  .replace("</head>", () => `<style>${text(".css").join("\n")}</style></head>`)
  .replace("</body>", () => `<script>${safe(answer)}</script><script type="module">${safe(code)}</script></body>`);
await writeFile(process.argv[2], html);
console.log(process.argv[2], `${(html.length / 1e6).toFixed(1)} MB`, Object.keys(files).join(" "));

import { readFile, writeFile, copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const { GITHUB_RUN_NUMBER: run, GITHUB_RUN_ATTEMPT: attempt = "1" } = process.env;
if (run && (!/^[1-9]\d*$/.test(run) || !/^[1-9]\d*$/.test(attempt))) throw Error("Invalid run number");
const version = run ? `v1.0.${23 + Number(run)}${attempt === "1" ? "" : "-r" + attempt}` : "dev-" + Date.now();
const time = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,16).replace("T"," ");
const worker = await readFile("sw.js","utf8");
const files = JSON.parse(worker.match(/const shell = (\[[^;]+\]);/)[1]);
if (!files.includes("index.html") || !files.every(f => /^[\w-]+\.(html|css|js|png|svg|webmanifest)$/.test(f)))
  throw Error("Invalid offline file list");
function inject(source, marker, value) {
  if (!source.includes(marker)) throw Error("Missing release marker " + marker);
  return source.replace(marker, value);
}
await mkdir("_site", {recursive:true});
for (const file of files) {
  if (file !== "index.html") await copyFile(file, "_site/" + file);
}
let page = await readFile("index.html","utf8");
page = inject(page, 'id="app-version">本地预览', 'id="app-version">' + version);
page = inject(page, 'id="release-time">—', 'id="release-time">' + time + " 北京时间");
await writeFile("_site/index.html", page);
await writeFile("_site/sw.js", inject(worker, 'const version = "local";', `const version = "${version}";`));
console.log(version, time, "UTC+8");

import { mkdir, rm, copyFile, readFile, writeFile } from "node:fs/promises";
const root = new URL("../", import.meta.url);
const output = new URL("dist/", root);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const file of [
  "index.html",
  "style.css",
  "catalog.json",
  "model.js",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
])
  await copyFile(new URL(file, root), new URL(file, output));
const app = await readFile(new URL("app.js", root), "utf8");
if (!app.includes("const HOSTED = false;"))
  throw new Error("Missing hosting configuration");
await writeFile(
  new URL("app.js", output),
  app.replace("const HOSTED = false;", "const HOSTED = true;"),
);

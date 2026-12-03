import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
const root = new URL("../", import.meta.url);
const output = new URL("dist/", root);
await mkdir(output, { recursive: true });
for (const file of ["index.html", "style.css", "catalog.json", "model.js"])
  await copyFile(new URL(file, root), new URL(file, output));
const app = await readFile(new URL("app.js", root), "utf8");
if (!app.includes("const HOSTED = false;"))
  throw new Error("Missing hosting configuration");
await writeFile(
  new URL("app.js", output),
  app.replace("const HOSTED = false;", "const HOSTED = true;"),
);
await writeFile(
  new URL("_headers", output),
  "/*\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  Content-Security-Policy: default-src 'self'; connect-src 'self' https://wttr.in; frame-ancestors 'none'; base-uri 'none'; form-action 'self'\n",
);

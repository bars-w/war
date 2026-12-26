import "./convert.js";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  cpSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { catalog, heroes } from "../src/data/catalog.mjs";

const output = ".generated/public";
rmSync(output, { recursive: true, force: true });
cpSync("licenses", output + "/licenses", { recursive: true });
const manifest = {};
for (const dir of ["models", "icons", "textures", "maps", "fonts", "audio"]) {
  mkdirSync(output + "/assets/" + dir, { recursive: true });
  for (const name of readdirSync("assets/" + dir).sort()) {
    const data = readFileSync("assets/" + dir + "/" + name);
    const hash = createHash("sha256").update(data).digest("hex");
    const id = dir + "/" + name.split(".")[0];
    const path =
      "assets/" + id + "-" + hash.slice(0, 12) + name.slice(name.indexOf("."));
    if (manifest[id]) throw Error("Duplicate asset " + id);
    manifest[id] = { path, size: data.length, hash };
    writeFileSync(output + "/" + path, data);
  }
}
function requireAsset(id) {
  if (!manifest[id]) throw Error("Missing asset " + id);
}
for (const hero of Object.keys(heroes)) {
  for (const lod of ["Lite", "Distance"])
    requireAsset("models/" + hero + "_" + lod);
  requireAsset("icons/" + hero);
}
for (const item of catalog) {
  for (const suffix of item.skin ? ["", "_Skin"] : [""]) {
    requireAsset("models/" + item.id + suffix);
    if (item.type < 3) requireAsset("icons/" + item.id + suffix);
  }
}
writeFileSync(output + "/manifest.json", JSON.stringify(manifest, null, 2));
writeFileSync(".generated/manifest.json", JSON.stringify(manifest));

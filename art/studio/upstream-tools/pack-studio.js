// Run after 'npm run model' in the supplied Studio_02 project.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, basename } from "node:path";
import { gzipSync } from "node:zlib";
import { catalog, file, heroes } from "../src/data/catalog.mjs";

const root = process.argv[2];
if (!root) throw new Error("Specify the built Studio_02 directory");
mkdirSync("assets/models", { recursive: true });
function pack(path) {
  const bytes = readFileSync(join(root, path));
  if (
    bytes.toString("ascii", 0, 4) !== "glTF" ||
    bytes.readUInt32LE(8) !== bytes.length
  )
    throw Error(path);
  writeFileSync(
    "assets/models/" + basename(path) + ".gz",
    gzipSync(bytes, { level: 7 }),
  );
}
for (const name of Object.keys(heroes))
  for (const lod of ["Lite", "Distance"])
    pack(name + "/" + name + "_" + lod + ".glb");
for (const item of catalog) {
  pack(file(item));
  if (item.skin) pack(file(item, true));
}

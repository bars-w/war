import { readdirSync, readFileSync } from "node:fs";
import { catalog, heroes } from "../src/studio/catalog.mjs";
export function embeddedStudio() {
  const files = {};
  for (const name of readdirSync("art/studio")) {
    if (name.endsWith(".glb.gz"))
      files[name.slice(0, -7)] = readFileSync("art/studio/" + name).toString(
        "base64",
      );
  }
  function check(id) {
    if (!files[id]) throw Error("Missing Studio model: " + id);
  }
  for (const hero of Object.keys(heroes)) {
    check(hero + "_Lite");
    check(hero + "_Distance");
  }
  for (const item of catalog) {
    check(item.id);
    if (item.skin) check(item.id + "_Skin");
  }
  return (
    '<script type="application/json" id="studio-data">' +
    JSON.stringify(files) +
    "</script>"
  );
}

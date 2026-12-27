import { statSync, globSync } from "node:fs";
import manifest from "../.generated/manifest.json" with { type: "json" };
import { hangarAssets, matchAssets } from "../src/resources/groups.js";
import { freshProfile, spec } from "../src/game/progression/career.js";
import { createMatch } from "../src/game/match/match.js";
import { levels } from "../src/data/levels.js";
const profile = freshProfile();
const hangar = new Set(hangarAssets(profile.hero, profile.kit));
const bytes = (ids) => ids.reduce((sum, id) => sum + manifest[id].size, 0);
for (const file of globSync("dist/web/{js/*.js,css/*.css,index.html}"))
  console.log(file, statSync(file).size);
console.log("Default 3D preview (bytes)", bytes([...hangar]));
for (const level of levels) {
  const match = createMatch(
    profile.hero,
    undefined,
    profile.kit,
    spec(profile),
    "domination",
    level.id,
  );
  console.log(
    "Additional 3D assets",
    level.id,
    bytes(matchAssets(match.state).filter((id) => !hangar.has(id))),
  );
}

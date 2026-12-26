import { mkdirSync } from "node:fs";
mkdirSync(".generated", { recursive: true });
import { readFileSync, writeFileSync } from "node:fs";
// Both supplied tables contain one record per line and no escaped separators.
function table(file, sep, numeric, count) {
  const [header, ...lines] = readFileSync("src/data/tables/" + file, "utf8")
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split(/\r?\n/);
  const fields = header.split(sep);
  if (lines.length !== count) throw Error(file + " row count");
  const ids = new Set();
  return lines.map((line, i) => {
    const row = line.split(sep);
    if (row.length !== fields.length || ids.has(row[0]))
      throw Error(file + " row " + (i + 2));
    ids.add(row[0]);
    return Object.fromEntries(
      fields.map((key, j) => {
        const value = numeric.includes(key) ? Number(row[j]) : row[j];
        if (typeof value === "number" && !Number.isFinite(value))
          throw Error(file + " " + key);
        return [key, value];
      }),
    );
  });
}
export const items = table("original_items.tsv", "\t", ["ID"], 1984);
export const weapons = table(
  "original_weapon_stats.csv",
  ",",
  "TypeId Level Rarity Damage FireRate ReloadTime Density BulletSpeed ClipSize Weight Range".split(
    " ",
  ),
  387,
);
const ids = new Set(items.map((item) => item.ID));
if (
  weapons.some(
    (g) =>
      !ids.has(g.TypeId) || !g.ClipSize || !g.FireRate || g.BulletSpeed <= 0,
  )
)
  throw Error("Invalid weapon");
writeFileSync(
  ".generated/catalog.json",
  JSON.stringify({ items, weapons }) + "\n",
);

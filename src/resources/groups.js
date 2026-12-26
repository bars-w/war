import { slots, weaponItem, weaponKey } from "../data/cast.js";
import { catalog } from "../data/catalog.mjs";
import { model, rack } from "../game/equipment/arsenal.js";
import { loadout } from "../data/data.js";

function equipment(kit, weapons) {
  return [
    catalog[17 + kit.wristId].id,
    ...weapons.map((w) => weaponKey(weaponItem(w, model(kit, w)))),
  ].map((key) => "models/" + key);
}
export function hangarAssets(hero, options, rail = false) {
  const kit = loadout(options);
  const weapon = rack(kit)[(options.previewSlot ?? 1) - 1];
  return [
    "textures/hangar",
    "textures/trim",
    ...(hero === 1 && rail ? ["textures/armor"] : []),
    "models/" + slots[hero] + "_Lite",
    ...equipment(kit, [weapon]),
  ];
}
export function mapAssets(level) {
  if (level.id === "tide")
    return [
      "textures/thalassa",
      "textures/trim",
      "textures/armor",
      "textures/hangar",
    ];
  const ids = [
    "textures/trim",
    "textures/hangar",
    "textures/plates",
    "textures/armor",
  ];
  if (level.outdoor)
    ids.push("textures/" + (level.frontier ? "frontiers" : level.id));
  return ids;
}
export function matchAssets({ level, P }) {
  const ids = new Set(mapAssets(level));
  for (const a of P) {
    if (a.robot) continue;
    ids.add("models/" + slots[a.h] + "_Distance");
    for (const kit of [
      a,
      ...(a.bonus?.presets ?? []).map((entry) => loadout(entry.kit)),
    ]) {
      for (const id of equipment(kit, rack(kit))) ids.add(id);
      ids.add("models/" + catalog[22 + kit.deviceId].id);
    }
  }
  return [...ids];
}

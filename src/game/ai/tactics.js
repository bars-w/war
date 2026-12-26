// Match coordinates are 1280 × 720, independent of display scale.
export const mapX = (x, level) => 172 + x * (936 / (level?.width ?? 2600)),
  mapY = (y) => 174 + y * 0.36;
export function spawnMarkers(level) {
  return level.spawns.map(([x, y], i) => ({
    x: mapX(x, level),
    y: mapY(y) - 8,
    i,
  }));
}
export function pickSpawn(level, mx, my) {
  return spawnMarkers(level).find((m) => Math.hypot(m.x - mx, m.y - my) <= 22)
    ?.i;
}
export function waypoint({ p, P, objective: o, control: c, round: r }) {
  const dist = (z) => Math.hypot(z.x - p.x, z.y - p.y);
  const closest = (rows) => rows.slice().sort((a, b) => dist(a) - dist(b))[0];
  if (p.dead || r?.waiting) return null;
  if (o?.artifact) {
    const relic = o.loot[0];
    if (relic.carrier === p) return null;
    return {
      target: relic.carrier ?? relic,
      label: relic.carrier
        ? relic.carrier.r === 0
          ? "ЗАЩИТИТЕ"
          : "ПЕРЕХВАТИТЕ"
        : "АРТЕФАКТ",
    };
  }
  if (o) {
    if (p.cargo) return { target: o.bases[0], label: "НА БАЗУ" };
    const dropped = closest(o.loot.filter((z) => !z.carrier));
    if (dropped) return { target: dropped, label: "КРИСТАЛЛ" };
    const crate = closest(o.crates.filter((z) => !z.ready));
    if (crate) return { target: crate, label: "ЯЩИК" };
  }
  if (c) {
    const z = c.order
      ? c.points[c.order - 1]
      : closest(c.points.filter((z) => z.owner !== 0 || z.contested));
    if (z) return { target: z, label: "ТОЧКА " + z.id };
  }
  if (r?.siege) {
    const boss = P.find((a) => !a.dead && a.robot === "boss");
    if (boss) return { target: boss, label: "КОЛОСС" };
    const drone = closest(P.filter((a) => a.r && !a.dead));
    if (drone) return { target: drone, label: "ДРОИДЫ" };
  }
  return null;
}

// Keep nameplates readable even when an entire wave enters at the same edge.
export function placeTag(taken, x, y, blocked = () => false) {
  const anchor = Math.max(45, Math.min(1235, x)),
    base = Math.max(34, Math.min(633, y));
  let fallback;
  for (const [dx, dy] of [
    [0, 0],
    [-88, 0],
    [88, 0],
    [0, -40],
    [-88, -40],
    [88, -40],
    [-176, 0],
    [176, 0],
    [0, -80],
    [-88, -80],
    [88, -80],
    [0, 40],
    [-88, 40],
    [88, 40],
    [0, 80],
    [-88, 80],
    [88, 80],
  ]) {
    const tx = anchor + dx,
      ty = base + dy;
    if (tx < 45 || tx > 1235 || ty < 34 || ty > 633) continue;
    if (
      taken.every(
        ([x0, y0]) => Math.abs(tx - x0) >= 86 || Math.abs(ty - y0) >= 38,
      )
    ) {
      if (!blocked(tx, ty)) return [tx, ty];
      fallback ??= [tx, ty];
    }
  }
  return fallback ?? [anchor, base];
}

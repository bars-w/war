import type { LootItem, Positioned, PositionedLoot, WaypointTarget, WaypointPlayer } from '../match/model';
import type { LevelConfig, SpawnPoint } from '../../arena/config';
import type { DominationControl, Fighter, Objective, RoundState } from '../match/model';
import { bossDisplayName, isBossRobot } from '../modes/rounds';

export interface WidthSource {
  readonly width?: number | null;
}

export interface SpawnSource extends WidthSource {
  readonly spawns: readonly SpawnPoint[];
}

export interface SpawnMarker {
  x: number;
  y: number;
  i: number;
}

export interface WaypointQuery {
  p: WaypointPlayer;
  P?: readonly Fighter[];
  objective?: Objective | null;
  control?: DominationControl | null;
  round?: RoundState | null;
}

export interface Waypoint {
  target: WaypointTarget;
  label: string;
}

// Match coordinates are 1280 × 720, independent of display scale.
export const mapX = (x: number, level?: WidthSource | null): number =>
  172 + x * (936 / (level?.width ?? 2600));
export const mapY = (y: number): number => 174 + y * 0.36;
export function spawnMarkers(level: SpawnSource & Pick<LevelConfig, 'spawns'>): SpawnMarker[] {
  return level.spawns.map(([x, y], i) => ({
    x: mapX(x, level),
    y: mapY(y) - 8,
    i,
  }));
}
export function pickSpawn(
  level: SpawnSource & Pick<LevelConfig, 'spawns'>,
  mx: number,
  my: number,
): number | undefined {
  return spawnMarkers(level).find((m) => Math.hypot(m.x - mx, m.y - my) <= 22)?.i;
}
export function waypoint({ p, P, objective: o, control: c, round: r }: WaypointQuery): Waypoint | null {
  const dist = (z: Positioned): number => Math.hypot(z.x - p.x, z.y - p.y);
  const closest = <T extends Positioned>(rows: readonly T[]): T | undefined =>
    rows.slice().sort((a, b) => dist(a) - dist(b))[0];
  if (p.dead || r?.waiting) return null;
  if (o?.artifact) {
    const relic = o.loot[0];
    if (!relic) return null;
    if (relic.carrier === p) return null;
    if (relic.carrier) {
      return {
        target: relic.carrier,
        label: relic.carrier.r === 0 ? 'ЗАЩИТИТЕ' : 'ПЕРЕХВАТИТЕ',
      };
    }
    const isPositioned = (z: LootItem): z is PositionedLoot => z.x !== undefined && z.y !== undefined;
    if (isPositioned(relic)) return { target: relic, label: 'АРТЕФАКТ' };
    return null;
  }
  if (o) {
    const home = o.bases[0];
    if (p.cargo && home) return { target: home, label: 'НА БАЗУ' };
    const isDropped = (z: (typeof o.loot)[number]): z is PositionedLoot =>
      !z.carrier && z.x !== undefined && z.y !== undefined;
    const dropped = closest(o.loot.filter(isDropped));
    if (dropped) return { target: dropped, label: 'КРИСТАЛЛ' };
    const crate = closest(o.crates.filter((z) => !z.ready));
    if (crate) return { target: crate, label: 'ЯЩИК' };
  }
  if (c) {
    const z = c.order ? c.points[c.order - 1] : closest(c.points.filter((z) => z.owner !== 0 || z.contested));
    if (z) return { target: z, label: 'ТОЧКА ' + z.id };
  }
  if (r?.siege) {
    const players = P ?? [];
    const boss = players.find((a) => !a.dead && isBossRobot(a.robot));
    if (boss) {
      const kind =
        boss.robot === 'warden' || boss.robot === 'hydra' || boss.robot === 'titan' ? boss.robot : 'boss';
      return { target: boss, label: bossDisplayName(kind) };
    }
    const drone = closest(players.filter((a) => a.r && !a.dead));
    if (drone) return { target: drone, label: 'ДРОИДЫ' };
  }
  return null;
}

const TAG_OFFSETS: readonly (readonly [number, number])[] = [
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
];

// Keep nameplates readable even when an entire wave enters at the same edge.
export function placeTag(
  taken: readonly (readonly [number, number])[],
  x: number,
  y: number,
  blocked: (x: number, y: number) => boolean = () => false,
): [number, number] {
  const anchor = Math.max(45, Math.min(1235, x)),
    base = Math.max(34, Math.min(633, y));
  let fallback: [number, number] | undefined;
  for (const [dx, dy] of TAG_OFFSETS) {
    const tx = anchor + dx,
      ty = base + dy;
    if (tx < 45 || tx > 1235 || ty < 34 || ty > 633) continue;
    if (taken.every(([x0, y0]) => Math.abs(tx - x0) >= 86 || Math.abs(ty - y0) >= 38)) {
      if (!blocked(tx, ty)) return [tx, ty];
      fallback ??= [tx, ty];
    }
  }
  return fallback ?? [anchor, base];
}

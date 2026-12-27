import { familyNames, itemIndex } from '../catalog/catalog.lookup';
import type { ArsenalWeapon } from './arsenal.types';

// The supplied TSV contains item names and descriptions. Magnitudes are gameplay estimates.
export const slotNames: Readonly<Partial<Record<number, string>>> = {
  120: 'Шлем',
  130: 'Наплечники',
  140: 'Жилет',
  150: 'Перчатки',
  168: 'Головной убор',
  169: 'Костюм',
  180: 'Штаны',
  190: 'Сапоги',
  50: 'Череп',
  51: 'Оптика',
  52: 'Мышцы',
  53: 'Скелет',
};
const family = [9, 4, 2, 8, 0, 1, 3, 6, 7, 5] as const;
const deviceRole = [0, 3, 1, 4, 2] as const;
const names = {
  head: 'Защита головы',
  armor: 'Щит',
  hp: 'Здоровье',
  speed: 'Скорость',
  power: 'Урон',
  resist: 'Все сопротивления',
  proc: 'Шанс эффекта',
  healing: 'Лечение',
  radius: 'Радиус взрыва',
  pierce: 'Пробитие',
  reload: 'Скорость перезарядки',
  range: 'Дальность',
  rate: 'Скорострельность',
  precision: 'Кучность',
  reserve: 'Боезапас',
  clip: 'Магазин',
  reloadPenalty: 'Время перезарядки',
  weight: 'Снижение веса',
  physical: 'Физическая защита',
  energy: 'Энергозащита',
  chemical: 'Химзащита',
  biological: 'Биозащита',
  wrist: 'Сила наручного',
  device: 'Сила установки',
};
export type EquipmentStat = keyof typeof names;
export type HardwareBonus = Partial<Record<EquipmentStat, number>>;
export type EquipmentStats = Record<EquipmentStat, number> & { setName?: string };
export type GearSelection = Record<string, number>;
export interface GearSource {
  gear?: Readonly<Record<string, number>> | null;
}
export interface HardwareItem {
  readonly id: number;
  readonly name: string;
  readonly socket: string;
  readonly label: string;
  readonly role: number | undefined;
  readonly w: number | undefined;
  readonly req: number | undefined;
  readonly bonus: HardwareBonus;
  readonly text: string;
}
export interface HardwareKit extends GearSource {
  gear: GearSelection;
  wristId?: number;
  deviceId?: number;
}

const isEquipmentStat = (key: string): key is EquipmentStat => key in names;
const statKeys: readonly EquipmentStat[] = [
  'head',
  'armor',
  'hp',
  'speed',
  'power',
  'resist',
  'proc',
  'healing',
  'radius',
  'pierce',
  'reload',
  'range',
  'rate',
  'precision',
  'reserve',
  'clip',
  'reloadPenalty',
  'weight',
  'physical',
  'energy',
  'chemical',
  'biological',
  'wrist',
  'device',
];
const emptyStats = (): EquipmentStats => ({
  head: 0,
  armor: 0,
  hp: 0,
  speed: 0,
  power: 0,
  resist: 0,
  proc: 0,
  healing: 0,
  radius: 0,
  pierce: 0,
  reload: 0,
  range: 0,
  rate: 0,
  precision: 0,
  reserve: 0,
  clip: 0,
  reloadPenalty: 0,
  weight: 0,
  physical: 0,
  energy: 0,
  chemical: 0,
  biological: 0,
  wrist: 0,
  device: 0,
});
const modTypes: readonly EquipmentStat[] = [
  'range',
  'rate',
  'rate',
  'rate',
  'rate',
  'precision',
  'rate',
  'radius',
  'reserve',
  'range',
  'power',
  'rate',
  'reserve',
  'reload',
];
const armorFocus: Readonly<Partial<Record<number, EquipmentStat>>> = {
  120: 'head',
  130: 'physical',
  140: 'energy',
  150: 'chemical',
  180: 'biological',
  190: 'speed',
};
const moduleFamilies: Readonly<Partial<Record<number, number>>> = { 622: 9, 623: 5, 624: 7 };
const moduleKinds: readonly EquipmentStat[] = ['range', 'weight', 'range', 'range', 'range'];

export const hardware = new Map<number, HardwareItem>();
for (const [id, item] of itemIndex) {
  const k = Math.floor(id / 1000),
    cat = Math.floor(k / 10),
    n = id % 1000;
  let socket: string | undefined;
  let label: string | undefined;
  let bonus: HardwareBonus = {};
  let w: number | undefined;
  let role: number | undefined;
  let req: number | undefined;
  const slotName = slotNames[k];
  if (slotName !== undefined) {
    socket = 's' + k;
    label = slotName;
    if (k < 168 || k > 169) {
      bonus.armor = 4 + Math.floor(n / 10);
      const focus = armorFocus[k];
      if (focus !== undefined) bonus[focus] = 1 + (n % 3);
    }
  } else if (cat >= 50 && cat <= 53) {
    socket = 's' + cat;
    const implantLabel = slotNames[cat];
    if (implantLabel === undefined) continue;
    label = implantLabel;
    const q = 2 + Math.floor(n / 3);
    if (cat === 50) bonus = { head: q * 2 };
    else {
      const options: readonly HardwareBonus[] = [
        { power: q, speed: 2 },
        { armor: q * 3, resist: q },
        { proc: q * 2, speed: 3 },
        { healing: q * 2, speed: 2 },
        { pierce: q * 2, radius: q * 2 },
      ];
      const option = options[k % 10];
      if (option !== undefined) bonus = option;
    }
  } else if (cat === 40 || cat === 41) {
    const gadgetSocket = cat === 40 ? 'wrist' : 'device';
    socket = gadgetSocket;
    role = deviceRole[k % 10];
    label = cat === 40 ? 'Наручный гаджет' : 'Установка';
    bonus[gadgetSocket] = n + 1;
  } else if (cat === 60 || cat === 61 || cat === 62) {
    socket = 'mod';
    label = 'Модуль';
    w = cat === 60 ? family[k % 10] : cat === 62 ? moduleFamilies[k] : undefined;
    const kind = cat === 62 ? moduleKinds[k % 10] : modTypes[k - 600];
    if (kind === undefined) continue;
    bonus[kind] = (n + 2) * (kind === 'reserve' ? 10 : kind === 'weight' ? 15 : 2);
    if (k === 612) bonus = { clip: 10 + n * 5, reloadPenalty: 5 + n * 2 };
    req = 10 + n * 5;
  } else if (cat === 80) {
    w = family[k % 10];
    socket = 'ammo' + w;
    label = 'Патроны';
    bonus.reserve = 5 + (n % 8) * 5;
  } else if (k === 810 || k === 811) {
    role = deviceRole[Math.floor(n / 100)];
    socket = k === 810 ? 'wAmmo' : 'dAmmo';
    label = k === 810 ? 'Заряд наручного' : 'Заряд установки';
    bonus[k === 810 ? 'wrist' : 'device'] = 1 + Math.floor((n % 100) / 2);
  } else if (k === 630) {
    socket = 'tracer';
    label = 'Трассер';
  } else continue;
  if (socket === undefined || label === undefined) continue;
  const parts: string[] = [];
  for (const key of Object.keys(bonus)) {
    if (!isEquipmentStat(key)) continue;
    const value = bonus[key];
    if (value === undefined) continue;
    parts.push(names[key] + ' +' + value + (['hp', 'armor'].includes(key) ? '' : '%'));
  }
  const text = parts.join('  ·  ') || (k === 630 ? 'Цвет вспышки при попадании' : 'Цветовой акцент на броне');
  hardware.set(id, {
    id,
    name: item.NAME_RU,
    socket,
    label,
    role,
    w,
    req,
    bonus,
    text,
  });
}
export function normalizeGear(
  options: GearSource | null | undefined,
  wristId: number,
  deviceId: number,
): GearSelection {
  const result: GearSelection = {};
  const gear = options?.gear;
  if (!gear) return result;
  for (const id of Object.values(gear)) {
    const g = hardware.get(id);
    if (!g) continue;
    if (g.role !== undefined && g.role !== (g.socket.startsWith('w') ? wristId : deviceId)) continue;
    result[g.socket] = id;
  }
  return result;
}
export function equipGear<T extends HardwareKit>(kit: T, id: number): T {
  const g = hardware.get(id);
  if (!g || !fitsCharge(g, kit)) return kit;
  const gear: GearSelection = { ...kit.gear };
  if (gear[g.socket] === id) delete gear[g.socket];
  else gear[g.socket] = id;
  const next = { ...kit, gear };
  if (g.socket === 'wrist') next.wristId = g.role;
  if (g.socket === 'device') next.deviceId = g.role;
  return next;
}
export function equipmentStats(kit: GearSource | null | undefined): EquipmentStats {
  const stats = emptyStats();
  const sets = new Map<number, number>();
  const gear = kit?.gear;
  if (!gear) return stats;
  for (const id of Object.values(gear)) {
    const g = hardware.get(id);
    if (!g || g.w !== undefined || g.socket === 'mod') continue;
    for (const key of statKeys) {
      const value = g.bonus[key];
      if (value !== undefined) stats[key] += value;
    }
    if (id < 200000 && g.bonus.armor) sets.set(id % 1000, (sets.get(id % 1000) ?? 0) + 1);
  }
  for (const [id, n] of sets)
    if (n >= 3) {
      stats.armor += 12;
      stats.setName = itemIndex.get(110000 + id)?.NAME_RU;
    }
  return stats;
}
export function fitsMod(
  mod: HardwareItem | undefined,
  w: number,
  gun: Pick<ArsenalWeapon, 'Level'>,
): boolean {
  if (
    mod?.socket !== 'mod' ||
    (mod.w !== undefined && mod.w !== w) ||
    (mod.req !== undefined && gun.Level > mod.req)
  )
    return false;
  const k = Math.floor(mod.id / 1000);
  // Exceptions listed on module cards in original_items.tsv.
  if (k >= 611 && k <= 613 && w === 9) return false;
  if (k === 620 && [5, 7, 9].includes(w)) return false;
  return true;
}
export function fitsCharge(
  g: HardwareItem | undefined,
  kit: { wristId?: number; deviceId?: number },
): boolean {
  if (!g) return false;
  return g.socket === 'wAmmo'
    ? g.role === kit.wristId
    : g.socket === 'dAmmo'
      ? g.role === kit.deviceId
      : true;
}
export function modifyGun(kit: GearSource | null | undefined, w: number, gun: ArsenalWeapon): ArsenalWeapon {
  if (!kit?.gear) return gun;
  const modId = kit.gear.mod;
  const ammoId = kit.gear['ammo' + w];
  const mod = modId === undefined ? undefined : hardware.get(modId);
  const ammo = ammoId === undefined ? undefined : hardware.get(ammoId);
  const active = fitsMod(mod, w, gun);
  if (!active && !ammo) return gun;
  const b: HardwareBonus = active && mod !== undefined ? mod.bonus : {};
  const m = (k: EquipmentStat): number => 1 + (b[k] ?? 0) / 100;
  return {
    ...gun,
    Damage: gun.Damage * m('power'),
    FireRate: gun.FireRate / m('rate'),
    Weight: gun.Weight * (1 - (b.weight ?? 0) / 100),
    ReloadTime: (gun.ReloadTime * m('reloadPenalty')) / m('reload'),
    ClipSize: Math.ceil(gun.ClipSize * m('clip') - 1e-8),
    Range: gun.Range * m('range'),
    Density: gun.Density * m('precision'),
    radiusBonus: m('radius'),
    stockBonus: m('reserve') + (ammo?.bonus.reserve ?? 0) / 100,
  };
}
export function hardwareLabel(g: HardwareItem): string {
  return (
    g.label +
    (g.w !== undefined ? ' • ' + (familyNames[g.w] ?? '') : '') +
    (g.req ? ' • оружие до ур. ' + g.req : '')
  );
}

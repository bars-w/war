import { overlays } from './overlays';
import { primitives } from './primitives';
import { timeLabel } from '../../features/battle/modes/trial';
import { drawing } from '../components/previews';
import { waypoint, placeTag } from '../../features/battle/ai/tactics';
import { labels as effectNames } from '../../features/battle/combat/status';
import { difficulties } from '../../features/battle/modes/rounds';
import { modelName, model, rack } from '../../features/arsenal/arsenal';
import { reloadScale } from '../../features/career/career';
import { roleInfo } from '../../features/roster/classes';
import { inside, rules, orderNames } from '../../features/battle/modes/domination';
import { hitHeight } from '../../features/battle/physics/physics';
import { W, cl, blue, red, gold, ink, white, guns, info } from '../../data/data';
import { required } from '../../features/battle/match/model';
import type { EffectStack, LootItem, MatchState, StatusEffect } from '../../features/battle/match/model';
import type { ModeRules } from '../../features/battle/modes/domination';
import type { HudAim } from './hud.types';
const M = Math;
const { sin, PI, abs, min } = Math;
const isStatusEffect = (type: string): type is StatusEffect => type in effectNames;
// Loot rows never carry a crate countdown; keep the historical truthiness check type-safe.
function lootHidden(z: LootItem): boolean {
  return ('ready' in z && Boolean(z.ready)) || Boolean(z.carrier);
}
export function drawHUD(
  g: CanvasRenderingContext2D,
  state: MatchState,
  { mx, my, scoreboard, map, hidden }: HudAim,
  mute?: boolean,
): void {
  const mapScale = 234 / (state.level?.width ?? W);
  const { p, P, score, t, X, Y, hurt, feed, mark, control } = state,
    cls = p.h;
  const rule: ModeRules = rules[state.gameType];
  const run = state.trial;
  if (run && scoreboard) {
    map = true;
    scoreboard = false;
  }
  const gun = model(p, p.gun),
    objective = state.objective;
  g.setTransform(g.canvas.width / 1280, 0, 0, g.canvas.height / 720, 0, 0);
  g.clearRect(0, 0, 1280, 720);
  if (hidden && !scoreboard && !map) return;
  const pen = primitives(g, t);
  const { box, line, dot, txt, poly, panel, tint, badge, progress } = pen;
  g.save();
  g.scale(state.zoom, state.zoom);
  g.translate(-X, -Y);
  const labels: [number, number][] = [];
  const centers = P.filter((a) => !a.dead).map((a) => ({
    x: (a.x - X) * state.zoom,
    y: (a.y - Y - hitHeight(a) * 0.55) * state.zoom,
  }));
  function occupied(x: number, y: number): boolean {
    if (Math.abs(x - mx) < 62 && Math.abs(y - my) < 35) return true;
    if (y < 148 && (x < 315 || x > 1021 || Math.abs(x - 640) < 184)) return true;
    return centers.some(
      (c) => Math.abs(x - c.x) < 39 + 16 * state.zoom && Math.abs(y - 6 - c.y) < 11 + 26 * state.zoom,
    );
  }
  for (const a of P) {
    if (a.dead) continue;
    const f = tint(a.r);
    g.save();
    g.translate(a.x, a.y - hitHeight(a) - 11);
    g.scale(1 / state.zoom, 1 / state.zoom);
    const sx = (a.x - X) * state.zoom,
      sy = (a.y - hitHeight(a) - 11 - Y) * state.zoom;
    if (sx < -5 || sx > 1285 || sy < -20 || sy > 720) {
      g.restore();
      continue;
    }
    const crowded =
      centers.filter((c) => Math.abs(sx - c.x) < 74 && Math.abs(sy + 39 * state.zoom - c.y) < 70).length > 1;
    const compact = a !== p && (crowded || state.zoom < 1.2);
    const [tx, ty] = placeTag(labels, sx, sy, occupied);
    labels.push([tx, ty]);
    const x = tx - sx,
      y = ty - sy;
    if (x || y) {
      line(x, y + 6, 0, 10, ink, 3);
      line(x, y + 6, 0, 10, f, 1.4);
    }
    g.font = 'bold 12px Arial';
    const tagWidth = cl(g.measureText(a.name).width + 14, 64, 84);
    if (!compact) box(x - tagWidth / 2, y - 18, tagWidth, 17, '#030e19b8');
    box(x - 32, y - 1, 64, 9, ink);
    box(x - 31, y, (62 * a.hp) / a.max, 3, a === p ? white : tint(a.r));
    box(x - 31, y + 4, (62 * a.armor) / a.cap, 2, a.r ? '#ff9865' : '#53aaff');
    g.shadowColor = 'black';
    g.shadowBlur = 4;
    if (!compact) txt(a.name, x, y - 5, 12, a === p ? white : f, 'center', 78);
    // Different shapes retain friend/foe and third-team identity without hue.
    if (a !== p) {
      const px = x - 31,
        py = y + 3;
      dot(px, py, 7, ink);
      if (a.r === 1) poly(f, px - 5, py - 4, px + 5, py - 4, px, py + 5);
      else if (a.r === 2) poly(f, px, py - 5, px + 5, py, px, py + 5, px - 5, py);
      else dot(px, py, 3.8, f);
    }
    g.shadowBlur = 0;
    if (a === p && p.reload > 0) {
      g.beginPath();
      g.strokeStyle = gold;
      g.lineWidth = 2;
      g.arc(x, y + 18, 9, -PI / 2, -PI / 2 + PI * 2 * (1 - p.reload / (gun.ReloadTime * reloadScale(p))));
      g.stroke();
    }
    if (a === p) {
      for (const s of [-1, 1]) {
        line(x + s * 10, y - 29, x, y - 22, ink, 7);
        line(x + s * 10, y - 29, x, y - 22, blue, 4);
      }
    }
    g.restore();
  }
  g.restore();
  const round = state.round;
  if (round && !scoreboard) {
    const living = P.filter((a) => a.r && !a.dead).length;
    panel(410, 77, 460, 34);
    txt(
      round.waiting
        ? 'ПЕРЕРЫВ   /   ' + Math.ceil(round.rest) + ' с'
        : round.siege
          ? 'ВОЛНА  ' +
            round.index +
            ' / 5    •    ' +
            required(difficulties[round.difficulty], 'round difficulty').toUpperCase() +
            '    •    ВРАГОВ ' +
            living +
            '   •   РЕЗЕРВ ' +
            round.revives
          : 'РАУНД ' + round.index + '   /   ПО ОДНОЙ ЖИЗНИ',
      640,
      99,
      14,
      gold,
    );
    if (round.siege && round.index === 5) {
      const boss = P.find((a) => a.robot === 'boss');
      if (boss && !boss.dead) {
        panel(463, 114, 354, 30);
        box(470, 135, 340, 4, '#261624');
        box(470, 135, (340 * (boss.hp + boss.armor)) / (boss.max + boss.cap), 4, red);
        txt('КОЛОСС     •     ' + Math.ceil(boss.hp + boss.armor), 640, 130, 13, white);
      }
      const b = round.bomb;
      if (b) {
        const x = (b.x - X) * state.zoom,
          y = (b.y - Y) * state.zoom;
        dot(x, y, 180 * state.zoom, '#ff344329');
        g.lineWidth = 3;
        g.strokeStyle = red;
        g.beginPath();
        g.arc(x, y, 180 * state.zoom, 0, Math.PI * 2);
        g.stroke();
        line(x, 0, x, y, '#ff503d98', 3);
        panel(x - 58, y - 63, 116, 28);
        txt('УДАР  ' + b.time.toFixed(1), x, y - 44, 14, red);
      }
    }
  }
  if (objective && !scoreboard) {
    if (!objective.artifact)
      for (const z of objective.bases) {
        const x = (z.x - X) * state.zoom,
          y = (z.y - Y) * state.zoom;
        panel(x - 54, y - 124, 108, 27);
        txt(z.r ? 'ИХ БАЗА' : 'СВОЯ БАЗА', x, y - 105, 13, tint(z.r));
        box(x - 62, y - 5, 124, 5, tint(z.r));
      }
    for (const z of objective.crates) {
      const x = (z.x - X) * state.zoom,
        y = (z.y - Y) * state.zoom,
        l = state.zoom;
      if (z.ready) {
        txt(Math.ceil(z.ready) + ' с', x, y - 6, 12, '#c0d0da');
        continue;
      }
      const c = z.value === 10 ? gold : blue;
      g.save();
      g.translate(x, y);
      g.scale(l, l);
      box(-25, -48, 50, 48, '#061522');
      box(-23, -46, 46, 43, '#475867');
      for (let i = 0; i < 5; i++) box(-21 + i * 9, -45, 6, 40, '#263644');
      for (const side of [-1, 1]) {
        line(-22, side < 0 ? -45 : -4, 22, side < 0 ? -4 : -45, '#818d96', 5);
        box(side * 20 - 2, -47, 4, 44, c);
      }
      box(-13, -34, 26, 20, '#0a1a29');
      txt('+' + z.value, 0, -20, 11, c);
      box(-25, -54, 50, 3, ink);
      box(-25, -54, (50 * z.hp) / z.max, 3, c);
      g.restore();
    }
    for (const z of objective.loot) {
      if (lootHidden(z)) continue;
      const x = ((z.x ?? Number.NaN) - X) * state.zoom,
        y = ((z.y ?? Number.NaN) - Y) * state.zoom - 46 + 5 * sin(t * 3);
      const r = z.value === 3 ? 14 : 21,
        color = z.value === 3 ? blue : gold;
      g.save();
      g.shadowBlur = 22;
      g.shadowColor = color;
      poly(color, x, y - r * 1.6, x + r, y - 4, x, y + r * 1.6, x - r, y - 4);
      g.restore();
      poly('#fffc', x, y - r * 1.6, x + r, y - 4, x, y + 3);
      poly('#11243a88', x - r, y - 4, x, y + 2, x, y + r * 1.6);
      txt(
        (z.value ? '+' + z.value : 'АРТЕФАКТ') + (z.remaining ? '  ' + Math.ceil(z.remaining) + ' с' : ''),
        x,
        y - r * 1.6 - 8,
        14,
        white,
      );
    }
    for (const a of P)
      if (a.cargo && !a.dead)
        badge(
          { id: a.cargo.value || '◆', owner: a.r },
          (a.x - X) * state.zoom,
          (a.y - Y - hitHeight(a)) * state.zoom - 60,
          15,
        );
    const carrier = objective.loot[0]?.carrier;
    const label = objective.artifact
      ? carrier
        ? 'АРТЕФАКТ   /   ' + carrier.name
        : 'ИЩИТЕ ◆ НА КАРТЕ'
      : p.cargo
        ? 'НА СИНЮЮ БАЗУ   +' + p.cargo.value
        : 'РАЗБЕЙТЕ ЯЩИК ВЫСТРЕЛОМ';
    panel(504, 77, 272, 33);
    txt(label, 640, 99, 15, gold);
  }
  if (control && !scoreboard) {
    for (const z of control.points) {
      const x = (z.x - X) * state.zoom;
      const y = (z.y - Y - 112) * state.zoom;
      if (x < 22 || x > 1258 || y < 36 || y > 656 || (y < 150 && (x < 270 || x > 980 || abs(x - 640) < 160)))
        continue;
      badge(z, x, y, 18 + z.pulse * 5);
      progress(z, x, y + 27, 62);
    }
  }
  if (!map && !scoreboard) {
    const goal = waypoint(state);
    if (goal) {
      const x = (goal.target.x - X) * state.zoom,
        y = (goal.target.y - 32 - Y) * state.zoom;
      if (x < 0 || x > 1280 || y < 0 || y > 720) {
        const angle = M.atan2(y - 360, x - 640),
          dx = M.cos(angle),
          dy = M.sin(angle);
        const d = min(538 / Math.max(0.001, abs(dx)), 202 / Math.max(0.001, abs(dy)));
        const u = cl(640 + d * dx, 100, 1180),
          v = cl(360 + d * dy, 164, 558);
        const dist = M.ceil(M.hypot(goal.target.x - p.x, goal.target.y - p.y) / 3);
        const color = (goal.target.r ?? 0) > 0 ? red : gold;
        panel(u - 69, v - 16, 138, 33);
        g.save();
        g.translate(u - 51, v);
        g.rotate(angle);
        poly(color, -7, -7, 8, 0, -7, 7, -4, 0);
        g.restore();
        txt(goal.label, u - 35, v - 1, 12, color, 'left');
        txt(dist + ' м', u - 35, v + 11, 11, white, 'left');
      }
    }
  }
  if (hurt > 0) {
    const a = g.createRadialGradient(640, 360, 240, 640, 360, 730);
    a.addColorStop(0, '#fa000000');
    a.addColorStop(1, 'rgba(255,35,0,' + hurt * 2 + ')');
    box(0, 0, 1280, 720, a);
  }
  if (run) {
    const course = required(control, 'trial control');
    const current = course.points[run.splits.length];
    const delta = run.delta;
    panel(20, 18, 236, 64);
    box(20, 18, 3, 64, blue);
    txt(state.level.name.toUpperCase(), 35, 43, 17, white, 'left');
    txt('ЗАБЕГ    /    ' + required(info[cls], 'hero info')[0].toUpperCase(), 35, 65, 13, blue, 'left');
    panel(470, 18, 340, 86);
    box(470, 18, 340, 3, gold);
    txt(timeLabel(M.round(run.elapsed * 1000)), 640, 59, 32);
    txt(current ? 'СЛЕДУЮЩАЯ ТОЧКА   ' + current.id : 'ФИНИШ', 640, 88, 15, gold);
    const zones = course.points;
    panel(640 - zones.length * 23, 108, zones.length * 46, 41);
    zones.forEach((z, i) => {
      badge(z, 640 + 46 * (i - (zones.length - 1) / 2), 129, 15);
    });
    if (!map) {
      panel(20, 647, 249, 55);
      txt('ЭНЕРГИЯ    ' + Math.ceil(p.e), 33, 669, 14, gold, 'left');
      box(33, 681, 218, 7, '#35505d');
      box(33, 681, p.e * 2.18, 7, gold);
      panel(300, 647, 680, 55);
      const pad = p.ground && state.level.pads?.some(([x, y]) => abs(p.x - x) < 39 && abs(p.y - y) < 3);
      txt(
        !run.started
          ? 'A / D    НАЧНИТЕ ДВИЖЕНИЕ'
          : pad
            ? 'ПРОБЕЛ    /    ТРАМПЛИН'
            : 'ПРОЙДЕНО    ' + run.splits.length + ' / ' + zones.length,
        640,
        669,
        16,
        pad ? blue : white,
      );
      txt(
        'M   карта        T   заново        Esc   пауза        S   под вентиляцией',
        640,
        690,
        14,
        '#c0d8e6',
      );
      panel(1000, 647, 260, 55);
      txt('РЕКОРД     ' + timeLabel(run.best.at(-1)), 1130, 672, 16, blue);
      txt(
        delta === null || delta === undefined
          ? 'ЛИЧНОЕ ВРЕМЯ'
          : (delta > 0 ? '+' : '') + (delta / 1000).toFixed(2) + ' с  К РЕКОРДУ',
        1130,
        692,
        12,
        delta !== null && delta !== undefined && delta > 0 ? gold : white,
      );
    }
  } else {
    // Pair the bars with words so the palette isn't the only cue.
    panel(20, 18, 249, 85);
    box(20, 18, 3, 85, blue);
    txt(
      required(info[cls], 'hero info')[0].toUpperCase() + '   /   ' + roleInfo(p.role).name.toUpperCase(),
      32,
      39,
      13,
      white,
      'left',
    );
    const bars: [number, string, number, number, string][] = [
      [0, 'ЗДОРОВЬЕ', p.hp, p.max, '#ff6c73'],
      [1, 'ЩИТ', p.armor, p.cap, blue],
      [2, 'ЭНЕРГИЯ', p.e, 100, gold],
    ];
    for (const [i, name, value, cap, color] of bars) {
      const y = 49 + i * 17;
      txt(name, 32, y + 9, 11, color, 'left');
      box(104, y + 1, 112, 7, '#35505d');
      box(104, y + 1, 112 * cl(value / cap, 0, 1), 7, color);
      txt(Math.ceil(Math.max(0, value)), 256, y + 10, 13, white, 'right');
    }
    if (score.length === 3) {
      panel(385, 18, 110, 52);
      box(385, 18, 5, 52, tint(2));
      txt(required(score[2], 'green team score'), 443, 50, 26, tint(2));
      txt('ЗЕЛЁНЫЕ', 443, 64, 10, tint(2));
    }
    for (const s of [-1, 1]) {
      const f = s < 0 ? blue : red;
      poly('#05111fec', 640, 18, 640 + s * 144, 18, 640 + s * 127, 71, 640, 71);
      const n = round?.siege
        ? s < 0
          ? required(score[0], 'blue team score')
          : P.filter((a) => a.r && !a.dead).length
        : required(score[s < 0 ? 0 : 1], 'team score');
      poly(f, 640 + s * 132, 18, 640 + s * 144, 18, 640 + s * 127, 71, 640 + s * 115, 71);
      txt(n, 640 + s * 86, 54, n >= 1000 ? 24 : 29, f);
      for (let i = 0; i < 15; i++)
        box(
          640 + s * (56 + 4 * i) - 1.5,
          62,
          3,
          3,
          i < (15 * n) / (rule.limit || Math.max(1, ...score)) ? f : '#476070',
        );
    }
    txt(
      String(M.floor(t / 60)).padStart(2, '0') + ':' + String(M.floor(t % 60)).padStart(2, '0'),
      640,
      46,
      24,
    );
    txt(round?.siege ? 'ВОЛНЫ / БОТЫ' : rule.limit ? 'ДО ' + rule.limit : 'НА ВРЕМЯ', 640, 63, 12, '#bacddc');
    if (control) {
      const span = control.points.length * 65 + 11;
      panel(640 - span / 2, 75, span, 49);
      control.points.forEach((z, i) => {
        const x = 640 + (i - (control.points.length - 1) / 2) * 65;
        badge(z, x, 94, 15);
        progress(z, x, 114, 49);
        if (control.order === i + 1) poly(white, x - 26, 89, x - 20, 94, x - 26, 99);
      });
      const zone = control.points.find((z) => inside(p, z));
      const ordered = control.order;
      panel(20, 610, 262, 36);
      box(30, 617, 23, 22, ordered ? gold : '#30495c');
      txt('Q', 41, 633, 14, ordered ? ink : white);
      txt(
        'РИФ   /   ' +
          (ordered ? 'УДЕРЖИВАТЬ ' + required(orderNames[ordered], 'control order') : 'ВЫБОР ЦЕЛИ АВТО'),
        65,
        633,
        14,
        ordered ? gold : white,
        'left',
      );
      if (zone && !scoreboard) {
        const own = zone.owner === 0;
        const label = zone.contested
          ? 'ИДЁТ БОЙ'
          : own
            ? 'ПОД КОНТРОЛЕМ'
            : zone.taking === 1
              ? 'НЕЙТРАЛИЗАЦИЯ'
              : 'ЗАХВАТ   ' + Math.floor(zone.progress * 100) + '%';
        panel(508, 591, 264, 55);
        badge(zone, 538, 617, 18);
        txt(label, 570, 615, 15, zone.contested ? gold : own ? blue : white, 'left');
        progress(zone, 660, 627, 180);
      } else if (
        !p.dead &&
        t > rule.seconds - 7 &&
        !scoreboard &&
        !control.points.some((z) => z.owner === 0)
      ) {
        panel(464, 601, 352, 43);
        txt('ЗАЙМИТЕ ЗОНУ НА 3 СЕКУНДЫ', 640, 619, 14, white);
        txt(
          control.points.map((z) => z.id + ' +' + z.rate).join('   •   ') + ' очка/с',
          640,
          635,
          13,
          '#b6d2e0',
        );
      }
    } else if (!round && !objective && !scoreboard && t > rule.seconds - 8) {
      panel(567, 77, 146, 23);
      txt('TAB    •    КОМАНДЫ', 640, 93, 12, '#c7dee9');
    }
    if (p.assistTime > 0) {
      panel(20, 108, 208, 29);
      txt('ПОМОЩЬ   +' + Math.round(p.assistAmount), 35, 128, 14, '#62f4b2', 'left');
    }
  }
  panel(1001, 18, 259, 116);
  g.save();
  g.beginPath();
  g.rect(1004, 19, 250, 109);
  g.clip();
  box(
    1010 + X * mapScale,
    22 + Y * 0.1,
    (1280 / state.zoom) * mapScale,
    (720 / state.zoom) * 0.1,
    '#90dfff1a',
  );
  g.strokeStyle = '#c4ecff56';
  g.lineWidth = 1;
  g.strokeRect(1010 + X * mapScale, 22 + Y * 0.1, (1280 / state.zoom) * mapScale, (720 / state.zoom) * 0.1);
  for (const [x, y, u, v, d, k] of state.level.floors) {
    g.beginPath();
    const corners: [number, number][] = [
      [x, y],
      [u, v],
      [u, v + d],
      [x, y + d],
    ];
    for (const [a, b] of corners) g.lineTo(1010 + a * mapScale, 22 + b * 0.1);
    g.closePath();
    g.fillStyle = k === 'vent' ? '#c08745' : '#476071';
    g.fill();
    line(1010 + x * mapScale, 22 + y * 0.1, 1010 + u * mapScale, 22 + v * 0.1, '#9cb6c5', 1.15);
  }
  g.restore();
  for (const a of P)
    if (!a.dead) dot(1010 + a.x * mapScale, 18 + a.y * 0.1, a === p ? 5 : 3, a === p ? white : tint(a.r));
  if (control)
    for (const z of control.points) {
      const x = 1010 + z.x * mapScale,
        y = 22 + z.y * 0.1;
      line(x, y - 9, x, y - 1, tint(z.owner), 1);
      badge(z, x, y - 17, 10);
    }
  if (objective) {
    if (!objective.artifact)
      for (const z of objective.bases) box(1007 + z.x * mapScale, 17 + z.y * 0.1, 6, 6, tint(z.r));
    for (const z of objective.crates)
      if (!z.ready) badge({ owner: -1, id: z.value || '◆' }, 1010 + z.x * mapScale, 15 + z.y * 0.1, 9);
    for (const z of objective.loot)
      if (!lootHidden(z))
        badge(
          { owner: -1, id: z.value || '◆' },
          1010 + (z.x ?? Number.NaN) * mapScale,
          15 + (z.y ?? Number.NaN) * 0.1,
          9,
        );
    for (const a of P) if (a.cargo) badge({ owner: a.r, id: '◆' }, 1010 + a.x * mapScale, 17 + a.y * 0.1, 10);
  }
  feed.forEach((m, i) => {
    panel(1070, 141 + i * 25, 195, 23);
    txt(m.txt, 1167, 157 + i * 25, 13, tint(m.r), 'center', 181);
  });
  if (!run) {
    // The slot numbers and silhouettes are identical to the ones in the hangar.
    rack(p).forEach((w, i) => {
      const x = 20 + i * 117,
        active = w === p.gun;
      panel(x, 648, 113, 56);
      box(x, 648, 113, active ? 3 : 1, active ? blue : '#45617a');
      const gun = model(p, w),
        image = drawing(w, gun);
      if (image.complete && image.naturalWidth) {
        g.save();
        g.globalAlpha = active ? 1 : 0.76;
        g.drawImage(image, x + 24, 652, 86, 30);
        g.restore();
      }
      box(x + 5, 655, 18, 18, active ? blue : '#354b60');
      txt(i + 1, x + 14, 669, 13, active ? ink : white);
      txt(
        w === 9 ? 'Ближний бой' : required(guns[w], 'weapon family')[0],
        x + 56,
        697,
        13,
        active ? blue : '#ccdbe5',
      );
    });
    const commands: [string, string, number][] = [
      ['ПКМ', p.wrist, p.rocket],
      ['G', p.device, p.deploy],
    ];
    const actions = p.bonus?.actions;
    if (actions?.some(Boolean))
      for (let i = 0; i < 2; i++)
        if (actions[i])
          commands.push([i ? 'X' : 'Z', i ? 'Ремонт' : 'Форсаж', required(p.activeCD[i], 'active cooldown')]);
    commands.forEach(([key, name, cooldown], i) => {
      const width = 358 / commands.length,
        x = 610 + i * width;
      panel(x, 648, width - 4, 56);
      const color = cooldown > 0 ? '#9fb5c7' : gold;
      txt(key, x + width / 2 - 2, 669, 14, color);
      txt(
        cooldown > 0 ? Math.ceil(cooldown) + ' с' : name,
        x + width / 2 - 2,
        693,
        13,
        cooldown > 0 ? '#b3c9dd' : white,
        'center',
        width - 10,
      );
      if (cooldown <= 0) box(x, 648, width - 4, 2, gold);
    });
    panel(973, 648, 287, 56);
    box(973, 648, 3, 56, gold);
    const title = modelName(p, p.gun);
    txt(title.toUpperCase(), 986, 669, 14, white, 'left', 255);
    const clip = required(p.ammo[p.gun], 'current magazine');
    const spare = required(p.reserve[p.gun], 'reserve ammunition');
    const low = clip / gun.ClipSize < 0.26;
    txt(
      p.reload > 0 ? 'ПЕРЕЗАРЯДКА' : p.gun === 9 ? 'УДАРЫ' : 'БОЕЗАПАС',
      986,
      693,
      12,
      low ? gold : '#b2cbd9',
      'left',
    );
    txt(
      p.gun === 9 ? '× ' + (clip + spare) : clip + ' / ' + spare,
      1245,
      694,
      21,
      low ? gold : white,
      'right',
    );
    box(
      978,
      701,
      273 * cl(p.reload > 0 ? 1 - p.reload / (gun.ReloadTime * reloadScale(p)) : clip / gun.ClipSize, 0, 1),
      3,
      p.reload > 0 ? blue : low ? gold : white,
    );
    if (mute) txt('ЗВУК ВЫКЛ.', 40, 154, 12, white, 'left');
    if (!p.dead) {
      const status =
        p.jam > 0
          ? 'СБОЙ ОРУЖИЯ'
          : p.stun > 0
            ? 'ОГЛУШЕНИЕ'
            : p.root > 0
              ? 'ОБЕЗДВИЖЕН'
              : p.snare > 0
                ? 'ЛОВУШКА'
                : p.toxin > 0
                  ? 'ЯД'
                  : p.effects.burn.length
                    ? 'ОЖОГ'
                    : p.effects.bleeding.length
                      ? 'КРОВОТЕЧЕНИЕ'
                      : p.sphere > 0
                        ? 'ЩИТ  ' + Math.ceil(p.shieldHP)
                        : p.guard > 0
                          ? 'ПОД КУПОЛОМ'
                          : '';
      if (status) {
        panel(20, 165, 155, 28);
        txt(status, 97, 185, 13, gold);
      }
      let row = 0;
      for (const [type, st] of Object.entries<EffectStack[]>(p.effects)) {
        if (!isStatusEffect(type) || !st.length) continue;
        const last = st.at(-1);
        if (!last) continue;
        const y = 197 + row++ * 22;
        panel(20, y, 155, 21);
        txt(
          effectNames[type] + ' ×' + st.length,
          28,
          y + 15,
          12,
          ['defense', 'might', 'regen', 'precision', 'swiftness'].includes(type) ? blue : gold,
          'left',
        );
        txt(Math.ceil(last.time) + ' с', 164, y + 15, 12, white, 'right');
      }
      const atPad = p.ground && state.level.pads?.some(([x, y]) => abs(p.x - x) < 39 && abs(p.y - y) < 3);
      if (atPad) {
        panel(432, 605, 416, 31);
        txt('ПРОБЕЛ   /   ПРЫЖОК С ТРАМПЛИНА', 640, 626, 14, blue);
      }
      const empty = !clip && !spare;
      if (p.nearSpawn || empty) {
        panel(920, 604, 340, 32);
        txt(
          p.nearSpawn
            ? p.stockTime > 0
              ? 'СНАБЖЕНИЕ   /   ' + Math.ceil(p.stockTime) + ' с'
              : p.bonus?.presets?.length
                ? 'E  /  БОЕЗАПАС      B  /  КОМПЛЕКТ'
                : 'E    /    ПОПОЛНИТЬ БОЕЗАПАС'
            : 'НЕТ ПАТРОНОВ    /    НА БАЗУ',
          1090,
          626,
          14,
          empty ? gold : blue,
        );
      }
    } else {
      if (p.out) {
        panel(440, 531, 400, 40);
        txt(
          required(round, 'round state').siege
            ? 'ВЫ ВЫБЫЛИ   •   ДО КОНЦА ВОЛНЫ'
            : 'ВЫ ВЫБЫЛИ   •   ДО КОНЦА РАУНДА',
          640,
          557,
          15,
          gold,
        );
      } else {
        panel(401, 301, 478, 116);
        txt('Возвращение через ' + M.ceil(p.dead), 640, 339, 23);
        txt('Точка возрождения   ·   1–3 или M и щелчок по карте', 640, 367, 15, white);
        for (let i = 0; i < 3; i++)
          txt(
            i + 1 + '  /  ' + required(['Старт', 'Фланг', 'Канал'][i], 'respawn point name'),
            496 + i * 144,
            397,
            15,
            p.spawnIndex === i ? gold : '#b6d2e0',
          );
      }
    }
    for (const i of [-1, 1]) {
      for (const w of [5, 2]) {
        const f = w === 5 ? '#030811' : white;
        const spread = p.recoil * 0.84;
        line(mx + (7 + spread) * i, my, mx + (16 + spread) * i, my, f, w);
        line(mx, my + (7 + spread) * i, mx, my + (16 + spread) * i, f, w);
      }
      if (mark > 0) for (const j of [-1, 1]) line(mx + 7 * i, my + 7 * j, mx + 15 * i, my + 15 * j, gold, 3);
    }
    g.beginPath();
    g.arc(mx, my, 2.8, 0, 2 * Math.PI);
    g.strokeStyle = ink;
    g.lineWidth = 3;
    g.stroke();
    g.strokeStyle = mark > 0 ? gold : blue;
    g.lineWidth = 1.5;
    g.stroke();
  }
  if (map || scoreboard) overlays(state, pen, { mx, my, map, scoreboard }, rule);
}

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
import type { CampaignFeedback } from '../../features/campaign/campaign.types';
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
  feedback?: CampaignFeedback | null,
): void {
  const mapScale = 198 / (state.level?.width ?? W);
  const { p, P, score, t, X, Y, hurt, feed, mark, control } = state,
    killMark = state.killMark ?? 0,
    cls = p.h;
  const rule: ModeRules = rules[state.gameType];
  const seconds = state.modeSeconds ?? rule.seconds;
  const scoreLimit = state.modeLimit ?? rule.limit;
  const effectiveRule: ModeRules = { ...rule, seconds, limit: scoreLimit };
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
    if (y > 620) return true;
    if (y < 136 && (x < 252 || x > 1034 || Math.abs(x - 640) < 190)) return true;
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
    box(x - 31, y + 4, (62 * a.shield) / a.shieldCap, 2, a.r ? '#ff9865' : '#53aaff');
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
        const phase = round.bossPhase ?? 1;
        const life = cl((boss.hp + boss.shield) / Math.max(1, boss.max + boss.shieldCap), 0, 1);
        panel(414, 116, 452, 40);
        box(424, 139, 432, 5, '#261624');
        box(424, 139, 432 * life, 5, phase === 3 ? gold : red);
        for (const cut of [0.34, 0.67]) line(424 + 432 * cut, 137, 424 + 432 * cut, 146, '#06111be6', 2);
        txt('КОЛОСС   ·   ФАЗА ' + phase + ' / 3', 428, 132, 12.5, white, 'left');
        txt(
          Math.ceil(boss.hp + boss.shield) + ' HP',
          860,
          132,
          11.5,
          phase === 3 ? gold : '#ffc1c5',
          'right',
        );
        txt(
          phase === 3
            ? 'ЯДРО ОТКРЫТО · УХОДИТЕ ИЗ КРАСНЫХ КРУГОВ'
            : 'ЦЕЛЬТЕСЬ В КОРПУС · СЛЕДИТЕ ЗА КРАСНЫМ КРУГОМ',
          640,
          150,
          9.5,
          phase === 3 ? gold : '#b8cfde',
        );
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
  if (state.surge && !scoreboard) {
    const hazard = state.surge;
    const urgent = hazard.warning || hazard.timer <= 3;
    panel(452, 116, 376, 35);
    box(452, 116, 3, 35, urgent ? '#ff9964' : gold);
    txt(
      urgent
        ? 'ТУРБИНЫ   ·   СБРОС ДАВЛЕНИЯ   ' + Math.max(0, hazard.timer).toFixed(1) + ' с'
        : 'ТУРБИНЫ   ·   ДО СБРОСА   ' + hazard.timer.toFixed(1) + ' с',
      640,
      131,
      11.5,
      urgent ? '#ffbd88' : gold,
    );
    txt(
      urgent ? 'ПРИСЯДЬТЕ  S / C   ·   НЕ ПРЫГАЙТЕ' : 'СБРОС НЕ БЬЁТ ПО ПРИСЕВШИМ',
      640,
      145,
      10.2,
      urgent ? white : '#aac7d8',
    );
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
    // Compact status block: words stay paired with bars as non-colour cues.
    panel(16, 14, 224, 66);
    box(16, 14, 3, 66, blue);
    txt(
      required(info[cls], 'hero info')[0].toUpperCase() + '  /  ' + roleInfo(p.role).name.toUpperCase(),
      28,
      31,
      12,
      white,
      'left',
      200,
    );
    const bars: [number, string, number, number, string][] = [
      [0, 'ЗДОРОВЬЕ', p.hp, p.max, '#ff6c73'],
      [1, 'ЩИТ', p.shield, p.shieldCap, blue],
      [2, 'ЭНЕРГИЯ', p.e, 100, gold],
    ];
    for (const [i, name, value, limit, color] of bars) {
      const y = 37 + i * 12;
      txt(name, 28, y + 8, 9.5, color, 'left');
      box(92, y + 1, 86, 5, '#35505d');
      box(92, y + 1, 86 * cl(value / limit, 0, 1), 5, color);
      txt(Math.ceil(Math.max(0, value)), 232, y + 8.5, 11.5, white, 'right');
    }
    if (score.length === 3) {
      panel(396, 14, 96, 46);
      box(396, 14, 4, 46, tint(2));
      txt(required(score[2], 'green team score'), 448, 42, 24, tint(2));
      txt('ЗЕЛЁНЫЕ', 448, 54, 9, tint(2));
    }
    for (const s of [-1, 1]) {
      const f = s < 0 ? blue : red;
      poly('#05111fec', 640, 14, 640 + s * 132, 14, 640 + s * 116, 62, 640, 62);
      const n = round?.siege
        ? s < 0
          ? required(score[0], 'blue team score')
          : P.filter((a) => a.r && !a.dead).length
        : required(score[s < 0 ? 0 : 1], 'team score');
      poly(f, 640 + s * 121, 14, 640 + s * 132, 14, 640 + s * 116, 62, 640 + s * 105, 62);
      txt(n, 640 + s * 79, 47, n >= 1000 ? 22 : 27, f);
      for (let i = 0; i < 15; i++)
        box(
          640 + s * (52 + 4 * i) - 1.5,
          53,
          3,
          3,
          i < (15 * n) / (scoreLimit || Math.max(1, ...score)) ? f : '#476070',
        );
    }
    txt(
      String(M.floor(t / 60)).padStart(2, '0') + ':' + String(M.floor(t % 60)).padStart(2, '0'),
      640,
      41,
      23,
    );
    txt(round?.siege ? 'ВОЛНЫ / БОТЫ' : scoreLimit ? 'ДО ' + scoreLimit : 'НА ВРЕМЯ', 640, 56, 11, '#bacddc');
    if (control) {
      const span = control.points.length * 65 + 11;
      panel(640 - span / 2, 68, span, 44);
      control.points.forEach((z, i) => {
        const x = 640 + (i - (control.points.length - 1) / 2) * 65;
        badge(z, x, 86, 14);
        progress(z, x, 103, 49);
        if (control.order === i + 1) poly(white, x - 25, 81, x - 19, 86, x - 25, 91);
      });
      const zone = control.points.find((z) => inside(p, z));
      if (zone && !scoreboard && !feedback?.radio) {
        const own = zone.owner === 0;
        const label = zone.contested
          ? 'ИДЁТ БОЙ'
          : own
            ? 'ПОД КОНТРОЛЕМ'
            : zone.taking === 1
              ? 'НЕЙТРАЛИЗАЦИЯ'
              : 'ЗАХВАТ   ' + Math.floor(zone.progress * 100) + '%';
        panel(530, 610, 222, 42);
        badge(zone, 554, 631, 15);
        txt(label, 578, 627, 13.5, zone.contested ? gold : own ? blue : white, 'left', 158);
        progress(zone, 662, 636, 150);
      }
    }
    if (p.assistTime > 0) {
      const ay = feedback?.lesson ? 161 : 86;
      panel(16, ay, 198, 26);
      txt('ПОМОЩЬ   +' + Math.round(p.assistAmount), 29, ay + 18, 13, '#62f4b2', 'left');
    }
  }
  panel(1050, 14, 214, 90);
  g.save();
  g.beginPath();
  g.rect(1054, 15, 206, 84);
  g.clip();
  box(
    1058 + X * mapScale,
    17 + Y * 0.078,
    (1280 / state.zoom) * mapScale,
    (720 / state.zoom) * 0.078,
    '#90dfff1a',
  );
  g.strokeStyle = '#c4ecff56';
  g.lineWidth = 1;
  g.strokeRect(
    1058 + X * mapScale,
    17 + Y * 0.078,
    (1280 / state.zoom) * mapScale,
    (720 / state.zoom) * 0.078,
  );
  for (const [x, y, u, v, d, k] of state.level.floors) {
    g.beginPath();
    const corners: [number, number][] = [
      [x, y],
      [u, v],
      [u, v + d],
      [x, y + d],
    ];
    for (const [a, b] of corners) g.lineTo(1058 + a * mapScale, 17 + b * 0.078);
    g.closePath();
    g.fillStyle = k === 'vent' ? '#c08745' : '#476071';
    g.fill();
    line(1058 + x * mapScale, 17 + y * 0.078, 1058 + u * mapScale, 17 + v * 0.078, '#9cb6c5', 1.15);
  }
  g.restore();
  for (const a of P)
    if (!a.dead)
      dot(1058 + a.x * mapScale, 15 + a.y * 0.078, a === p ? 4.5 : 2.8, a === p ? white : tint(a.r));
  if (control)
    for (const z of control.points) {
      const x = 1058 + z.x * mapScale,
        y = 17 + z.y * 0.078;
      line(x, y - 7, x, y - 1, tint(z.owner), 1);
      badge(z, x, y - 15, 9);
    }
  if (objective) {
    if (!objective.artifact)
      for (const z of objective.bases) box(1055 + z.x * mapScale, 14 + z.y * 0.078, 5, 5, tint(z.r));
    for (const z of objective.crates)
      if (!z.ready) badge({ owner: -1, id: z.value || '◆' }, 1058 + z.x * mapScale, 13 + z.y * 0.078, 8);
    for (const z of objective.loot)
      if (!lootHidden(z))
        badge(
          { owner: -1, id: z.value || '◆' },
          1058 + (z.x ?? Number.NaN) * mapScale,
          13 + (z.y ?? Number.NaN) * 0.078,
          8,
        );
    for (const a of P)
      if (a.cargo) badge({ owner: a.r, id: '◆' }, 1058 + a.x * mapScale, 14 + a.y * 0.078, 9);
  }
  feed.slice(0, 3).forEach((m, i) => {
    panel(1056, 109 + i * 21, 208, 19);
    txt(m.txt, 1160, 123 + i * 21, 11.5, tint(m.r), 'center', 194);
  });
  if (!run) {
    // The slot numbers and silhouettes are identical to the ones in the hangar.
    rack(p).forEach((w, i) => {
      const x = 16 + i * 86,
        y = 662,
        active = w === p.gun;
      panel(x, y, 82, 44);
      box(x, y, 82, active ? 3 : 1, active ? blue : '#45617a');
      const gun = model(p, w),
        image = drawing(w, gun);
      if (image.complete && image.naturalWidth) {
        g.save();
        g.globalAlpha = active ? 1 : 0.76;
        g.drawImage(image, x + 22, y + 3, 54, 23);
        g.restore();
      }
      box(x + 4, y + 4, 17, 17, active ? blue : '#354b60');
      txt(i + 1, x + 12.5, y + 17, 12, active ? ink : white);
      txt(
        w === 9 ? 'Клинок' : required(guns[w], 'weapon family')[0],
        x + 41,
        y + 36,
        11,
        active ? blue : '#ccdbe5',
        'center',
        78,
      );
    });
    const commands: [string, string, number, boolean][] = [
      ['ПКМ', p.wrist, p.rocket, false],
      ['G', p.device, p.deploy, false],
    ];
    const actions = p.bonus?.actions;
    if (actions?.some(Boolean))
      for (let i = 0; i < 2; i++)
        if (actions[i])
          commands.push([
            i ? 'X' : 'Z',
            i ? 'Ремонт' : 'Форсаж',
            required(p.activeCD[i], 'active cooldown'),
            i === 0,
          ]);
    if (control) {
      const ordered = control.order;
      commands.push([
        'Q',
        ordered ? 'Риф: ' + required(orderNames[ordered], 'control order') : 'Риф: авто',
        0,
        ordered > 0,
      ]);
    }
    commands.forEach(([key, name, cooldown, hot], i) => {
      const x = 456 + i * 72,
        y = 662;
      panel(x, y, 68, 44);
      const color = cooldown > 0 ? '#9fb5c7' : gold;
      txt(key, x + 34, y + 16, 12.5, color);
      txt(
        cooldown > 0 ? Math.ceil(cooldown) + ' с' : name,
        x + 34,
        y + 34,
        10.5,
        cooldown > 0 ? '#b3c9dd' : white,
        'center',
        62,
      );
      if (cooldown <= 0) box(x, y, 68, 2, hot ? blue : gold);
    });
    panel(1000, 662, 264, 44);
    box(1000, 662, 3, 44, gold);
    const title = modelName(p, p.gun);
    txt(title.toUpperCase(), 1012, 678, 12.5, white, 'left', 236);
    const clip = required(p.ammo[p.gun], 'current magazine');
    const spare = required(p.reserve[p.gun], 'reserve ammunition');
    const low = clip / gun.ClipSize < 0.26;
    txt(
      p.reload > 0 ? 'ПЕРЕЗАРЯДКА' : p.gun === 9 ? 'УДАРЫ' : 'БОЕЗАПАС',
      1012,
      696,
      10.5,
      low ? gold : '#b2cbd9',
      'left',
    );
    txt(
      p.gun === 9 ? '× ' + (clip + spare) : clip + ' / ' + spare,
      1252,
      697,
      19,
      low ? gold : white,
      'right',
    );
    box(
      1005,
      701,
      254 * cl(p.reload > 0 ? 1 - p.reload / (gun.ReloadTime * reloadScale(p)) : clip / gun.ClipSize, 0, 1),
      2.5,
      p.reload > 0 ? blue : low ? gold : white,
    );
    if (mute) txt('ЗВУК ВЫКЛ.', 250, 28, 10.5, '#ffb04e', 'left');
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
      const conditionTop = feedback?.lesson ? 192 : 165;
      if (status) {
        panel(16, conditionTop, 150, 24);
        txt(status, 91, conditionTop + 17, 12.5, gold);
      }
      let row = 0;
      for (const [type, st] of Object.entries<EffectStack[]>(p.effects)) {
        if (!isStatusEffect(type) || !st.length) continue;
        const last = st.at(-1);
        if (!last) continue;
        const y = conditionTop + 28 + row++ * 21;
        panel(16, y, 150, 20);
        txt(
          effectNames[type] + ' ×' + st.length,
          23,
          y + 14,
          11.5,
          ['defense', 'might', 'regen', 'precision', 'swiftness'].includes(type) ? blue : gold,
          'left',
        );
        txt(Math.ceil(last.time) + ' с', 157, y + 14, 11.5, white, 'right');
      }
      const atPad = p.ground && state.level.pads?.some(([x, y]) => abs(p.x - x) < 39 && abs(p.y - y) < 3);
      if (atPad && !feedback?.radio) {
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
      if (mark > 0) {
        for (const j of [-1, 1]) {
          line(mx + 7 * i, my + 7 * j, mx + 17 * i, my + 17 * j, '#03101cd9', 5.5);
          line(mx + 7 * i, my + 7 * j, mx + 16 * i, my + 16 * j, gold, 2.8);
        }
      }
    }
    if (killMark > 0) {
      const k = cl(killMark / 0.46, 0, 1);
      const radius = 23 + (1 - k) * 12;
      g.beginPath();
      g.arc(mx, my, radius, 0, Math.PI * 2);
      g.strokeStyle = '#03101ce0';
      g.lineWidth = 5;
      g.stroke();
      g.strokeStyle = '#ffe3a8';
      g.lineWidth = 2.4;
      g.stroke();
      for (const i of [-1, 1])
        for (const j of [-1, 1]) {
          line(
            mx + (radius - 6) * i,
            my + (radius - 6) * j,
            mx + (radius + 5) * i,
            my + (radius + 5) * j,
            '#03101cf0',
            6,
          );
          line(
            mx + (radius - 6) * i,
            my + (radius - 6) * j,
            mx + (radius + 4) * i,
            my + (radius + 4) * j,
            white,
            3.2,
          );
        }
      txt('ЦЕЛЬ УСТРАНЕНА', mx, my - radius - 12, 10.5, '#ffe0a0', 'center', 170);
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
  const wrap = (text: string, maxWidth: number, size: number): string[] => {
    g.font = 'bold ' + size + 'px Arial';
    const rows: string[] = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (line && g.measureText(next).width > maxWidth) {
        rows.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) rows.push(line);
    return rows.slice(0, 2);
  };
  if (!run && feedback?.lesson && !scoreboard && !map) {
    const lesson = feedback.lesson;
    panel(16, 91, 326, 68);
    box(16, 91, 3, 68, gold);
    txt(
      'ОБУЧЕНИЕ ' + (feedback.lessonDone + 1) + ' / ' + feedback.lessonCount + '  ·  ' + lesson.title,
      28,
      110,
      11.5,
      gold,
      'left',
      250,
    );
    g.font = 'bold 10.5px Arial';
    const keyWidth = Math.min(116, Math.max(40, g.measureText(lesson.keys).width + 14));
    box(332 - keyWidth, 98, keyWidth, 18, '#294558');
    txt(lesson.keys, 332 - keyWidth / 2, 111, 10.5, white, 'center', keyWidth - 6);
    wrap(lesson.body, 302, 12.2).forEach((row, i) => {
      txt(row, 28, 130 + i * 16, 12.2, '#e4f2f9', 'left', 304);
    });
  }
  if (!run && feedback?.radio && !scoreboard && !map) {
    panel(378, 590, 524, 58);
    box(378, 590, 3, 58, blue);
    txt(feedback.radio.speaker.toUpperCase() + '  ·  ЭФИР', 392, 608, 10.5, gold, 'left', 480);
    wrap(feedback.radio.text, 492, 12.5).forEach((row, i) => {
      txt(row, 392, 626 + i * 16, 12.5, white, 'left', 496);
    });
  }
  if (map || scoreboard) overlays(state, pen, { mx, my, map, scoreboard }, effectiveRule);
}

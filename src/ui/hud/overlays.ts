import { white, blue, ink, gold, info } from '../../data/data';
import { mapX, mapY, spawnMarkers } from '../../features/battle/ai/tactics';
import { roleInfo } from '../../features/roster/classes';
import { required } from '../../features/battle/match/model';
import type { LootItem, MatchState } from '../../features/battle/match/model';
import type { ModeRules } from '../../features/battle/modes/domination';
import type { HudOverlayView, HudPen } from './hud.types';

// Loot rows never carry a crate countdown; keep the historical truthiness check type-safe.
function lootHidden(z: LootItem): boolean {
  return ('ready' in z && Boolean(z.ready)) || Boolean(z.carrier);
}

export function overlays(
  state: MatchState,
  pen: HudPen,
  { mx, my, map, scoreboard }: HudOverlayView,
  rule: ModeRules,
): void {
  const { p, P, objective, control, round, score, trial: run } = state;
  const { box, line, dot, txt, poly, panel, tint, badge } = pen;
  if (map && !scoreboard) {
    box(0, 0, 1280, 720, '#01081088');
    panel(116, 92, 1048, 535);
    txt(
      state.level.name.toUpperCase() + '    /    ' + (run ? 'ЗАБЕГ' : rule.name.toUpperCase()),
      156,
      137,
      19,
      white,
      'left',
    );
    txt('M   /   КАРТА', 1121, 137, 14, blue, 'right');
    const x = (u: number): number => mapX(u, state.level),
      y = mapY;
    for (const [a, b, u, v, d, k] of state.level.floors) {
      poly(k === 'vent' ? '#c08745' : '#476071', x(a), y(b), x(u), y(v), x(u), y(v + d), x(a), y(b + d));
      line(x(a), y(b), x(u), y(v), '#a2bccc', 1.3);
    }
    if (objective && !objective.artifact)
      for (const z of objective.bases) txt(z.r ? 'ИХ БАЗА' : 'СВОЯ БАЗА', x(z.x), y(z.y) - 35, 13, tint(z.r));

    if (control) for (const z of control.points) badge(z, x(z.x), y(z.y) - 17, 15);
    if (objective) {
      for (const z of objective.crates)
        if (!z.ready) badge({ id: z.value || '◆', owner: -1 }, x(z.x), y(z.y) - 17, 15);
      for (const z of objective.loot)
        if (!lootHidden(z))
          badge({ id: z.value || '◆', owner: -1 }, x(z.x ?? Number.NaN), y(z.y ?? Number.NaN) - 17, 15);
    }
    for (const a of P)
      if (!a.dead) {
        dot(x(a.x), y(a.y) - 5, 6, a === p ? white : tint(a.r));
        txt(
          a.name + (a.cargo ? ' ◆' : ''),
          x(a.x),
          y(a.y) - 19,
          13,
          a.cargo ? gold : a === p ? white : tint(a.r),
        );
      }
    for (const [px, py] of state.level.pads ?? []) {
      const u = x(px),
        v = y(py) - 6;
      for (const y0 of [v, v - 7]) {
        line(u - 7, y0, u, y0 - 5, blue, 3);
        line(u, y0 - 5, u + 7, y0, blue, 3);
      }
    }
    if (!run)
      for (const m of spawnMarkers(state.level)) {
        dot(m.x, m.y, 20, '#040e17');
        dot(m.x, m.y, 17, m.i === p.spawnIndex ? gold : blue);
        txt(m.i + 1, m.x, m.y + 6, 17, ink);
      }
    txt(
      run
        ? 'МАРШРУТ    ' +
            required(control, 'trial control')
              .points.map((z) => z.id)
              .join('   →   ')
        : 'Нажмите на 1, 2 или 3 на карте, чтобы выбрать точку возрождения.  Выбрана ' + (p.spawnIndex + 1),
      640,
      603,
      16,
      white,
    );
    dot(mx, my, 5, 'black');
    dot(mx, my, 3, white);
  }
  if (scoreboard) {
    box(0, 0, 1280, 720, '#01081068');
    panel(221, 136, 838, 447);
    box(221, 136, 838, 3, blue);
    txt(
      state.level.name.toUpperCase() + '    /    ' + (run ? 'ЗАБЕГ' : rule.name.toUpperCase()),
      249,
      179,
      19,
      white,
      'left',
    );
    txt(
      round?.siege ? 'ОТБИТО  ' + required(score[0], 'siege score') + ' / 5' : score.join('   :   '),
      1028,
      180,
      24,
      white,
      'right',
    );
    const columns: [string, number][] = [
      ['Боец', 250],
      ['Персонаж', 378],
      ['Класс', 504],
    ];
    if (control) columns.push(['Захв.', 677], ['Устр.', 748], ['Гибели', 827]);
    else columns.push(['Устр.', 688], ['Гибели', 787]);
    columns.push(['Урон', 902], ['Помощь', 1029]);
    for (const [label, x] of columns) {
      txt(label.toUpperCase(), x, 218, 13, '#abc3d5', x < 600 ? 'left' : 'right');
    }
    for (const a of P) {
      const y = 231 + a.i * (round?.siege ? 38 : 46) + a.r * (round?.siege ? 7 : 10);
      const team = tint(a.r);
      box(246, y, 786, round?.siege ? 35 : 43, a === p ? '#195369bd' : a.r ? '#611f343f' : '#18425b70');
      box(246, y, 3, round?.siege ? 35 : 43, team);
      txt(a.name, 258, y + 25, a.name.length > 7 ? 12 : 15, team, 'left');
      if (a.dead && !a.out) txt(Math.ceil(a.dead) + ' с', 360, y + 28, 13, '#ed9c87', 'right');
      txt(
        a.out ? 'Выбыл' : a.robot ? 'Дроид' : required(info[a.h], 'hero info')[0],
        378,
        y + 25,
        15,
        white,
        'left',
      );
      txt(roleInfo(a.role).name, 504, y + 28, 16, roleInfo(a.role).tint, 'left');
      const stats: [number, number][] = [];
      if (control) stats.push([a.captures, 677], [a.kills, 748], [a.deaths, 827]);
      else stats.push([a.kills, 688], [a.deaths, 787]);
      stats.push([a.damage, 902], [a.support, 1020]);
      for (const [val, x] of stats) txt(Math.round(val), x, y + 28, 17, white, 'right');
    }
    txt(
      control
        ? 'Захваты засчитываются всем союзникам в зоне в момент её перехода.'
        : 'Помощь учитывает щиты, восстановленные союзникам.',
      249,
      557,
      14,
      '#a6c2d2',
      'left',
    );
    txt('TAB    /    ЗАКРЫТЬ', 1028, 557, 13, blue, 'right');
  }
}

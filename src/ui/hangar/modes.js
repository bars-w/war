import { $, button } from "../components/dom.js";
import { keyFor, saveTrial, timeLabel } from "../../game/modes/trial.js";
import { url } from "../../resources/images.js";
import { difficulties } from "../../game/modes/rounds.js";
import { getLevel, levels } from "../../data/levels.js";
import { info } from "../../data/data.js";
import { icon } from "../components/icons.js";
import {
  DOMINATION,
  rules,
  createControl,
} from "../../game/modes/domination.js";

// Draw the briefing from the same platforms and coordinates used in the match.
function briefingMap(level, dom) {
  const sx = (x) => Math.round(x * (611 / (level.width ?? 2600)) + 5),
    sy = (y) => Math.round(y * 0.22 + 5);
  const plates = level.floors
    .map(
      ([x, y, u, v, d, k]) =>
        `<path fill="${k === "vent" ? "#ec9c49" : k === "cargo" ? "#b7bda0" : "#4d6774"}" d="M${sx(x)} ${sy(y)}L${sx(u)} ${sy(v)}v${d * 0.22}L${sx(x)} ${sy(y + d)}Z"/><path stroke="#b6cfda" stroke-width="2" d="M${sx(x)} ${sy(y)}L${sx(u)} ${sy(v)}"/>`,
    )
    .join("");
  const markers = dom
    ? createControl(level)
        .points.map(
          (z) => `<g transform="translate(${sx(z.x)} ${sy(z.y) - 21})">
 <path fill="#ffb74c" stroke="#071823" stroke-width="3" d="M0 -21L21 0 0 21 -21 0Z"/>
 <text text-anchor="middle" y="6" fill="#071823" font-size="18" font-weight="bold">${z.id}</text></g>`,
        )
        .join("")
    : "";
  const pads = (level.pads ?? [])
    .map(
      ([x, y]) =>
        `<path stroke="#59fffc" fill="none" stroke-width="4" d="M${sx(x) - 7} ${sy(y) - 8}l7 -6 7 6m-14 7l7 -6 7 6"/>`,
    )
    .join("");
  const start = sy(level.spawns[0][1]) - 10;
  return `<svg class="tactics" viewBox="0 0 620 238" role="img" aria-label="${level.name}. Старт слева.">
 ${plates}<path d="M30 ${start - 11}l19 11 -19 11Z" fill="#56efff"/><path d="M590 ${start - 11}l-19 11 19 11Z" fill="#ff5261"/>
 ${markers}${pads}</svg>`;
}
export const formatMode = (type) =>
  (type === "survival"
    ? "PvE"
    : rules[type].teams === 3
      ? "2 × 2 × 2"
      : type === "duel"
        ? "1 × 1"
        : "3 × 3") +
  "　 /　 " +
  rules[type].seconds / 60 +
  " мин";
export function bindModes(actions) {
  const { pop, persist, refresh, close, switchTab, panel, toast, play } =
    actions;
  $("modePicker").onclick = () => {
    pop(
      "modes",
      "Режим боя",
      '<section id="challenge"><b>Осада　/　Сложность</b></section><div id="modeList"></div>',
    );
    for (const [i, label] of difficulties.entries()) {
      const b = button("stage" + i, label, () => {
        actions.p.difficulty = i;
        persist();
        for (const el of $("challenge").querySelectorAll("button"))
          el.setAttribute("aria-pressed", String(el === b));
      });
      b.setAttribute("aria-pressed", String(actions.p.difficulty === i));
      $("challenge").append(b);
    }
    for (const [type, rule] of Object.entries(rules)) {
      const pick = button(
        "mode-" + type,
        icon(rule.icon) +
          "<span><b>" +
          rule.name +
          " <em>" +
          formatMode(type) +
          "</em></b><small>" +
          rule.detail +
          "</small></span>",
        () => {
          actions.p.gameType = type;
          persist();
          refresh();
          close();
        },
      );
      pick.setAttribute("aria-pressed", String(type === actions.p.gameType));
      $("modeList").append(pick);
    }
  };
  $("rules").onclick = () => chooseMap(false);
  function chooseMap(course) {
    const dom = course || actions.p.gameType === DOMINATION;
    pop(
      "rules",
      "Выбор карты",
      course
        ? `<div id="maps"></div><p><b>Забег • ${info[actions.p.hero][0]}</b><br>Выберите арену. Пройдите точки по порядку, начиная с A.</p><div class="guide">Наведите на карту для просмотра схемы. Голубые стрелки отмечают трамплины.</div>`
        : `<div id="maps"></div><p><b>${rules[actions.p.gameType].name}　 /　 ${formatMode(actions.p.gameType)}</b><br>
    ${rules[actions.p.gameType].detail}</p>
    <div class="guide">Наведите на карту, чтобы увидеть схему.　 <kbd>Пробел</kbd> Прыжок с трамплина　 <kbd>S</kbd> / <kbd>C</kbd> Пройти под шлюзом</div>`,
    );
    for (const level of [...levels].sort(
      (a, b) =>
        (b.id === "tide" ? 3 : b.frontier ? 2 : Number(!!b.outdoor)) -
        (a.id === "tide" ? 3 : a.frontier ? 2 : Number(!!a.outdoor)),
    )) {
      const chosen = actions.p.levelId === level.id;
      const card = button(
        "map-" + level.id,
        `<div class="location"><img alt="" src="${url("maps/map-" + level.id)}">
       ${briefingMap(level, dom)}
       <strong>${level.name}<small>${chosen ? "✓ ВЫБРАНА" : level.id === "tide" ? "НОВАЯ" : ""}</small></strong></div>
       <span>${course ? level.team : dom ? level.route : level.team}</span>`,
        () => {
          actions.p.levelId = level.id;
          persist();
          refresh();
          close();
          if (course) trialInfo();
        },
      );
      card.setAttribute("aria-pressed", String(chosen));
      card.style.setProperty("--accent", level.color);
      $("maps").append(card);
    }
  }
  const beginRun = () => play("trial");
  function trialInfo() {
    const level = getLevel(actions.p.levelId);
    const best = actions.p.trials[keyFor(level, actions.p.hero)];
    pop(
      "course",
      "Забег на время",
      `<div class="courseHead"><b>${level.name}</b> • ${info[actions.p.hero][0]}</div>
      ${briefingMap(level, true)}
      <p>Пройдите точки <b>${level.sites.map((_, i) => "ABCDE"[i]).join(" → ")}</b> по порядку. Время пойдёт с первого шага или прыжка. Для отметки достаточно коснуться зоны.</p>
      <p>${level.team}</p>
      <div class="guide"><kbd>M</kbd> Карта　<kbd>T</kbd> Рестарт　<kbd>Esc</kbd> Пауза</div>
      <p>Соло, без стрельбы и ботов. Рекорд для этого бойца　<b>${timeLabel(best?.at(-1))}</b></p>`,
    );
    panel.append(
      button("startRun", "На старт", beginRun, "primary"),
      button("chooseRunMap", "Сменить карту", () => chooseMap(true)),
    );
  }
  $("trial").onclick = trialInfo;
  function trialReport(state) {
    const run = state.trial,
      result = run.splits.at(-1),
      record = saveTrial(actions.p, state);
    if (record) persist();
    $("menu").hidden = false;
    switchTab(0);
    pop(
      "course",
      record ? "Личный рекорд" : "Маршрут пройден",
      `<div class="courseHead"><b>${state.level.name}</b> • ${info[state.p.h][0]}</div>
     <div class="totalTime">${timeLabel(result)}</div>
     <div class="splitList"><div>Точка</div><div>Время</div><div>Прошлый рекорд</div>${run.splits.map((n, i) => "<b>" + state.control.points[i].id + "</b><b>" + timeLabel(n) + "</b><span>" + timeLabel(run.best[i]) + "</span>").join("")}</div><p>Забеги сохраняют личное время отдельно от статистики боёв.</p>`,
    );
    panel.append(
      button("againRun", "Повторить", beginRun, "primary"),
      button("startFight", "В бой", play),
      button("toHangar", "В ангар", close),
    );
    if (!actions.saved) toast("Скачайте профиль, чтобы сохранить рекорд.");
  }
  return trialReport;
}

import { cast, slots, weaponItem } from "./studio/cast.js";
import { studioImage } from "./studio/images.js";
import { keyFor, saveTrial, timeLabel } from "./trial.js";
import dockPic from "../art/map-dock.jpg";
import millPic from "../art/map-mill.jpg";
import reactorPic from "../art/map-reactor.jpg";
import spanPic from "../art/map-span.jpg";
import polarPic from "../art/map-polar.jpg";
import cityPic from "../art/map-city.jpg";
import tidePic from "../art/map-tide.jpg";
import gardenPic from "../art/map-garden.jpg";
import orbitPic from "../art/map-orbit.jpg";
const mapPics = {
  tide: tidePic,
  garden: gardenPic,
  orbit: orbitPic,
  dock: dockPic,
  mill: millPic,
  reactor: reactorPic,
  span: spanPic,
  polar: polarPic,
  city: cityPic,
};
import { preview } from "./previews.js";
import { awards } from "./decorations.js";
import { difficulties } from "./rounds.js";
import {
  slotNames,
  hardware,
  equipGear,
  equipmentStats,
  hardwareLabel,
} from "./equipment.js";
import { tierOf, objectiveXP } from "./experience.js";
import { bindAudio } from "./audio.js";
import { arm, model, modelName, rack, familyNames } from "./arsenal.js";
import { library } from "./library.js";
import {
  schools,
  points as classPoints,
  learn,
  classLevel,
} from "./schools.js";
import { getLevel, levels } from "./levels.js";
import { info, guns, stations, wrists, mainWeapons, loadout } from "./data.js";
import {
  initial,
  freshProfile,
  restore,
  rank,
  spec,
  available,
  train,
  buy,
  claim,
  toggleItem,
  perks,
  mobility,
  branches,
  types,
  catalog,
  contracts,
  contractProgress,
  settle,
  weaponDamage,
  saveKit,
  useKit,
} from "./career.js";
import { icon } from "./icons.js";
import { DOMINATION, rules, createControl } from "./domination.js";
import {
  FREE,
  roles,
  roleInfo,
  allowed,
  chooseRole,
  checkGear,
} from "./classes.js";

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString("ru-RU");
const cost = (n) => icon("credit") + " " + fmt(n);
const meter = (n, d) =>
  '<span class="meter"><i style="width:' + (100 * n) / d + '%"></i></span>';
const outcome = (r) => (r.wins ? "Победа" : r.draws ? "Ничья" : "Поражение");
const portrait = slots.map(studioImage);
const key = "sector07.career.v13";
const pages = ["hangar", "train", "store", "jobs"];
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
const controls = [
  ["A / D", "Движение"],
  ["ЛКМ", "Огонь или удар"],
  ["W / Пробел", "Прыжок и манёвр"],
  ["ПКМ / F", "Наручное устройство"],
  ["S / C", "Присесть и пройти под шлюзом"],
  ["G", "Установить устройство"],
  ["M", "Удерживать для карты"],
  ["R", "Перезарядить"],
  ["1–5", "Сменить оружие"],
  ["[ / ]", "Предыдущее / следующее"],
  ["Z / X", "Форсаж / восстановление"],
  ["B", "Комплект у базы"],
  ["1–3", "Выбор точки после гибели"],
  ["Колесо", "Масштаб"],
  ["M + ЛКМ", "Выбрать точку на карте"],
  ["H", "Скрыть интерфейс"],
  ["E", "Пополнение на базе"],
  ["Home / End", "Дальше / ближе"],
  ["Tab", "Счёт и классы команд"],
  ["Q", "Приказ в режиме «Захват»"],
  ["Esc", "Пауза"],
  ["V", "Звук вкл. / выкл."],
];
const hints =
  '<div class="bindings">' +
  controls
    .map(([k, a]) => "<div><kbd>" + k + "</kbd>" + a + "</div>")
    .join("") +
  "</div>";
function button(id, txt, fn, cls = "") {
  const b = document.createElement("button");
  b.id = id;
  b.className = cls;
  b.innerHTML = txt;
  b.onclick = fn;
  return b;
}
export function hangar({ play, leave, resume, audio }) {
  let p = freshProfile(),
    tab = 0,
    category = 0,
    slot = 1,
    timeout,
    dialog = "",
    tryDye = null,
    saved = true;
  const panel = $("body");
  const inspect = () => {
    const active = $("base").classList.toggle("inspecting");
    $("inspect").innerHTML =
      icon(active ? "left" : "aim") + (active ? "Вернуться" : "Осмотр");
    $("inspect").setAttribute("aria-expanded", String(active));
    if (!active) $("framing").firstElementChild.click();
  };
  $("inspect").onclick = inspect;
  $("inspect").innerHTML = icon("aim") + "Осмотр";
  try {
    const old =
      localStorage.getItem(key) ??
      localStorage.getItem("sector07.career.v12") ??
      localStorage.getItem("sector07.career.v11") ??
      localStorage.getItem("sector07.career.v10") ??
      localStorage.getItem("sector07.career.v9") ??
      localStorage.getItem("sector07.career.v8") ??
      localStorage.getItem("sector07.career.v4");
    if (old) p = restore(JSON.parse(old));
    else {
      const legacy = localStorage.getItem("dock3kit");
      if (legacy) p = initial(JSON.parse(legacy));
      else p.levelId = "tide";
    }
  } catch {
    p = freshProfile();
    p.levelId = "tide";
    saved = false;
  }
  function persist() {
    try {
      localStorage.setItem(key, JSON.stringify(p));
      saved = true;
    } catch {
      saved = false;
    }
    $("storage").textContent = saved
      ? "Прогресс сохраняется в этом браузере. Для переноса скачайте профиль."
      : "Хранилище браузера недоступно. Скачайте профиль перед выходом.";
  }
  function toast(msg) {
    $("toast").textContent = msg;
    $("toast").hidden = false;
    clearTimeout(timeout);
    timeout = setTimeout(() => ($("toast").hidden = true), 2600);
  }
  function close() {
    $("base").hidden = false;
    $("base").inert = false;
    $("overlay").hidden = true;
    $("options").hidden = true;
    dialog = "";
    panel.replaceChildren();
    document.activeElement?.blur();
  }
  function pop(type, title, html = "") {
    dialog = type;
    $("backDialog").hidden = true;
    $("backDialog").onclick = null;
    $("box").dataset.screen = type;
    $("base").inert = true;
    $("toast").hidden = true;
    $("overlay").hidden = false;
    $("options").hidden = type !== "settings";
    $("modalTitle").textContent = title;
    panel.innerHTML = html;
    $("box").scrollTop = 0;
    $("close").onclick = type === "pause" ? resume : close;
    document.activeElement?.blur();
  }
  function hide() {
    close();
    $("menu").hidden = true;
    $("toast").hidden = true;
  }
  function switchTab(n) {
    if ($("base").classList.contains("inspecting")) inspect();
    tab = n;
    tryDye = null;
    pages.forEach((name, i) => {
      $(name).hidden = i !== n;
      $("nav").children[i].classList.toggle("on", i === n);
    });
    $("viewer").hidden = n === 3;
    $("inspect").hidden = n !== 0;
    $("turntable").hidden = n === 3;
    $("base").className = pages[tab];
    refresh();
  }
  function setSlot(n) {
    slot = n;
    refresh();
  }
  for (const [i, name] of pages.entries())
    $("nav").children[i].onclick = () => switchTab(i);
  $("brand").onclick = () => switchTab(0);
  $("level").onclick = () => switchTab(1);
  $("wallet").onclick = () => switchTab(2);
  $("settings").innerHTML = icon("settings");
  function settings() {
    pop("settings", "Настройки");
    panel.append(
      button("showHelp", icon("key") + "Как играть и управление", () =>
        guide(true),
      ),
    );
  }
  function guide(fromSettings = false) {
    const rule = rules[p.gameType],
      h = p.hero;
    pop(
      "help",
      "Как играть",
      '<div id="briefHelp"><section><b>' +
        info[h][0] +
        "　·　" +
        roleInfo(p.role).name +
        "</b><p>" +
        info[h][2] +
        "</p><p>Смена класса и бойца слева. Для замены оружия нажмите его изображение справа.</p></section>" +
        "<section><b>" +
        rule.name +
        "　·　" +
        getLevel(p.levelId).name +
        "</b><p>" +
        rule.detail +
        "</p><p>Режим и карта внизу ангара. Для старта нажмите «В бой» или Enter.</p></section></div>" +
        "<h3>Управление в бою</h3>" +
        hints,
    );
    if (fromSettings) backTo(settings);
  }
  $("settings").onclick = settings;
  $("help").innerHTML = icon("key") + "Как играть";
  $("help").onclick = () => guide();
  bindAudio();
  const selected = () => rack(p.kit)[slot - 1];
  function backTo(fn) {
    $("backDialog").hidden = false;
    $("backDialog").onclick = fn;
  }
  function showLibrary(options = {}) {
    const { socket, source, weaponOnly } = options;
    const complete = () => {
      persist();
      refresh();
      if (source === locker) locker();
      else close();
    };
    library(
      pop,
      p.kit,
      selected(),
      (id, w, dest) => {
        if (w == null) {
          const g = hardware.get(id),
            removed = p.kit.gear[g.socket] === id;
          p.kit = loadout(equipGear(p.kit, id));
          const unlocked = !checkGear(p);
          complete();
          toast(
            (unlocked ? "Свободный комплект　·　" : "") +
              (removed ? "Снято　" : "Надето　") +
              g.name,
          );
        } else {
          if (!arm(p.kit, id, dest)) return;
          slot = dest;
          complete();
          toast("Слот " + slot + "　·　" + modelName(p.kit, w));
        }
      },
      slot,
      { socket, weaponOnly, profile: p },
    );
    if (source) backTo(source);
  }
  $("arsenal").onclick = () => showLibrary();
  $("arsenal").innerHTML = icon("bag") + "Арсенал";
  $("learnNow").onclick = () => switchTab(1);
  function identity() {
    pop(
      "identity",
      "Позывной бойца",
      '<div id="identity"><label>До 10 букв, цифр или знаков _ и -<input autocomplete="off" type="text" maxlength="10" id="callsign" placeholder="ВЫ"></label><button id="finishKit" class="primary">Сохранить</button></div><p>Позывной виден над бойцом и в статистике матча.</p>',
    );
    $("callsign").value = p.callsign;
    $("callsign").focus();
    $("callsign").oninput = (e) => {
      e.target.value = e.target.value.replace(/[^а-яА-ЯёЁa-zA-Z0-9_-]/g, "");
    };
    $("finishKit").onclick = () => {
      p.callsign = $("callsign").value.trim();
      persist();
      refresh();
      close();
    };
    $("callsign").onkeydown = (e) => {
      if (e.key === "Enter") $("finishKit").click();
    };
  }
  $("editName").onclick = identity;
  function locker() {
    pop(
      "locker",
      "Броня и импланты",
      '<div id="gearSummary"></div><div id="worn"></div><div id="lockerFoot"><span>Нажмите на ячейку, чтобы выбрать предмет. Три части одной серии дают +12 щита.</span><button class="primary" id="finishLocker">Готово</button></div>',
    );
    const stats = equipmentStats(p.kit),
      b = spec(p);
    $("gearSummary").textContent =
      "Щит " +
      b.cap +
      "　·　Защита головы " +
      stats.head +
      "%　·　Скорость " +
      b.pace +
      (stats.setName ? "　·　" + stats.setName : "");
    const cells = [120, 130, 140, 150, 180, 190, 168, 169, 50, 51, 52, 53].map(
      (id, i) => [
        "s" + id,
        slotNames[id],
        [
          "helmet",
          "shield",
          "armor",
          "watch",
          "pack",
          "boot",
          "helmet",
          "paint",
          "implant",
          "aim",
          "speed",
          "implant",
        ][i],
      ],
    );
    cells.push(
      ["mod", "Модуль", "gear"],
      ["tracer", "Трассер", "bolt"],
      ["wAmmo", "Заряд наручного", "watch"],
      ["dAmmo", "Заряд установки", "slots"],
    );
    for (const w of rack(p.kit))
      cells.push(["ammo" + w, familyNames[w], "rifle"]);
    for (const [i, [socket, name, glyph]] of cells.entries()) {
      if ([0, 8, 12, 16].includes(i)) {
        const label = document.createElement("h3");
        label.textContent = {
          0: "Броня и внешний вид",
          8: "Импланты",
          12: "Модули и заряды",
          16: "Боеприпасы по слотам",
        }[i];
        $("worn").append(label);
      }
      const id = p.kit.gear[socket],
        g = hardware.get(id),
        cell = document.createElement("div");
      cell.className = "cell" + (g ? " filled" : "");
      const open = button(
        "socket-" + socket,
        icon(glyph) +
          "<span><small></small><b></b></span>" +
          (g ? "" : icon("plus")),
        () => showLibrary({ socket, source: locker }),
      );
      open.querySelector("small").textContent = name;
      open.querySelector("b").textContent = g?.name ?? "Выбрать";
      open.title = g ? g.name + " · " + g.text : name;
      cell.append(open);
      if (g) {
        const clear = button("remove" + id, "×", () => {
          p.kit = loadout(equipGear(p.kit, id));
          persist();
          refresh();
          locker();
        });
        clear.title = "Снять " + g.name;
        clear.setAttribute("aria-label", clear.title);
        cell.append(clear);
      }
      $("worn").append(cell);
    }
    $("finishLocker").onclick = close;
  }
  $("locker").onclick = locker;
  function gadget(field) {
    const wrist = field === "wristId",
      socket = wrist ? "wrist" : "device";
    pop(
      "gadgets",
      wrist ? "Наручный гаджет" : "Установка",
      '<p>Комплект класса отмечен значком. Другая модель того же семейства сохранит класс. При смене семейства откроется свободный комплект без школ.</p><div id="families"></div>',
    );
    const families = wrist ? wrists : stations;
    const tips = wrist
      ? [
          "Прямой выстрел с взрывом",
          "Отравляет цель на 5 с",
          "Взрывается по дуге",
          "Перехватывает огонь спереди",
          "Восстанавливает щиты рядом",
        ]
      : [
          "Обстреливает противников",
          "Удерживает и замедляет врага",
          "Взрывается при приближении",
          "Уменьшает урон внутри",
          "Восстанавливает щиты рядом",
        ];
    families.forEach((name, id) => {
      const row = button(
        "family" + id,
        icon(roles[id].icon) +
          "<span><b>" +
          name +
          "</b><small>" +
          tips[id] +
          "</small></span><em>" +
          (!wrist && id !== 2 ? 30 : 15) +
          " с</em>" +
          (p.role === id ? icon("check") : ""),
        () => {
          const gear = { ...p.kit.gear };
          delete gear[socket];
          p.kit = loadout({ ...p.kit, [field]: id, gear });
          const changes = !checkGear(p);
          persist();
          refresh();
          close();
          if (changes) toast("Выбран свободный комплект");
        },
      );
      row.setAttribute("aria-pressed", String(p.kit[field] === id));
      $("families").append(row);
    });
    panel.append(
      button(
        "models",
        "Выбрать модель из арсенала",
        () => showLibrary({ socket, source: () => gadget(field) }),
        "primary",
      ),
    );
  }
  $("wristId").onclick = () => gadget("wristId");
  $("deviceId").onclick = () => gadget("deviceId");
  $("medals").onclick = () => {
    const list = awards(p);
    pop(
      "awards",
      "Достижения",
      '<div id="awardTabs"></div><div id="badges"></div>',
    );
    const show = (classList) => {
      $("badges").replaceChildren();
      for (const row of list.filter(
        (row) => (row.classId != null) === classList,
      )) {
        const li = document.createElement("section");
        li.className = row.earned ? "earned" : "";
        li.innerHTML =
          icon(row.icon) +
          "<div><b>" +
          row.title +
          "</b><small>" +
          row.text +
          "</small>" +
          meter(Math.min(row.value, row.goal), row.goal) +
          "</div><em>" +
          (row.earned
            ? "Получено"
            : row.value.toLocaleString("ru") +
              " / " +
              row.goal.toLocaleString("ru") +
              (row.unit ?? "")) +
          "</em>";
        $("badges").append(li);
      }
      for (const [j, el] of [...$("awardTabs").children].entries())
        el.setAttribute("aria-pressed", String(j === +classList));
    };
    for (const [i, name] of ["В бою", "По классам"].entries())
      $("awardTabs").append(button("aw" + i, name, () => show(!!i)));
    $("awardTabs").insertAdjacentHTML(
      "beforeend",
      "<b>Получено　" +
        list.filter((x) => x.earned).length +
        " / " +
        list.length +
        "</b>",
    );
    show(false);
  };
  const formatMode = (type) =>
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
  $("modePicker").onclick = () => {
    pop(
      "modes",
      "Режим боя",
      '<section id="challenge"><b>Осада　/　Сложность</b></section><div id="modeList"></div>',
    );
    for (const [i, label] of difficulties.entries()) {
      const b = button("stage" + i, label, () => {
        p.difficulty = i;
        persist();
        for (const el of $("challenge").querySelectorAll("button"))
          el.setAttribute("aria-pressed", String(el === b));
      });
      b.setAttribute("aria-pressed", String(p.difficulty === i));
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
          p.gameType = type;
          persist();
          refresh();
          close();
        },
      );
      pick.setAttribute("aria-pressed", String(type === p.gameType));
      $("modeList").append(pick);
    }
  };
  $("rules").onclick = () => chooseMap(false);
  function chooseMap(course) {
    const dom = course || p.gameType === DOMINATION;
    pop(
      "rules",
      "Выбор карты",
      course
        ? `<div id="maps"></div><p><b>Забег • ${info[p.hero][0]}</b><br>Выберите арену. Пройдите точки по порядку, начиная с A.</p><div class="guide">Наведите на карту для просмотра схемы. Голубые стрелки отмечают трамплины.</div>`
        : `<div id="maps"></div><p><b>${rules[p.gameType].name}　 /　 ${formatMode(p.gameType)}</b><br>
    ${rules[p.gameType].detail}</p>
    <div class="guide">Наведите на карту, чтобы увидеть схему.　 <kbd>Пробел</kbd> Прыжок с трамплина　 <kbd>S</kbd> / <kbd>C</kbd> Пройти под шлюзом</div>`,
    );
    for (const level of [...levels].sort(
      (a, b) =>
        (b.id === "tide" ? 3 : b.frontier ? 2 : Number(!!b.outdoor)) -
        (a.id === "tide" ? 3 : a.frontier ? 2 : Number(!!a.outdoor)),
    )) {
      const chosen = p.levelId === level.id;
      const card = button(
        "map-" + level.id,
        `<div class="location"><img alt="" src="${mapPics[level.id]}">
       ${briefingMap(level, dom)}
       <strong>${level.name}<small>${chosen ? "✓ ВЫБРАНА" : level.id === "tide" ? "НОВАЯ" : ""}</small></strong></div>
       <span>${course ? level.team : dom ? level.route : level.team}</span>`,
        () => {
          p.levelId = level.id;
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
    const level = getLevel(p.levelId);
    const best = p.trials[keyFor(level, p.hero)];
    pop(
      "course",
      "Забег на время",
      `<div class="courseHead"><b>${level.name}</b> • ${info[p.hero][0]}</div>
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
      record = saveTrial(p, state);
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
    if (!saved) toast("Скачайте профиль, чтобы сохранить рекорд.");
  }
  $("go").onclick = play;
  $("sound").onclick = audio;
  $("full").onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      toast("Полноэкранный режим недоступен");
    }
  };
  document.addEventListener("fullscreenchange", () => {
    $("full").textContent = document.fullscreenElement
      ? "В окно"
      : "На весь экран";
  });
  $("save").onclick = () => {
    const file = new Blob([JSON.stringify(p, null, 2)], {
      type: "application/json",
    });
    const link = document.createElement("a");
    link.download = "Sector-07-profile.json";
    link.href = URL.createObjectURL(file);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  };
  $("load").onclick = () => $("file").click();
  $("file").onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      if (f.size > 100000) throw Error();
      const next = restore(JSON.parse(await f.text()));
      pop(
        "import",
        "Загрузка профиля",
        "<p>Уровень " +
          rank(next.xp).level +
          "　 /　 " +
          fmt(next.credits) +
          " кредитов　 /　 Матчей " +
          next.stats.matches +
          '</p><p class="guide">Текущий локальный профиль будет заменён.</p>',
      );
      panel.append(
        button(
          "commit",
          "Заменить профиль",
          () => {
            p = next;
            slot = 1;
            persist();
            close();
            switchTab(0);
            toast("Профиль загружен");
          },
          "primary",
        ),
        button("cancel", "Отмена", close),
      );
    } catch {
      toast("Нужен JSON профиля «Сектора» в формате v4");
    }
  };
  function iconNode(id) {
    const el = document.createElement("span");
    el.innerHTML = icon(id);
    return el;
  }
  function verifyRole() {
    if (!checkGear(p)) toast("Свободный комплект • Снаряжение сохранено");
  }
  $("roleChange").onclick = () => {
    pop(
      "roles",
      "Боевой класс",
      "<p>" +
        info[p.hero][0] +
        '　 /　 Класс задаёт два гаджета и школы навыков. Оружие выбирайте свободно.</p><div id="roleGrid"></div>',
    );
    for (const id of [...roles.keys(), FREE]) {
      const r = roleInfo(id),
        free = id === FREE,
        locked = !free && !allowed(p.hero, id);
      const equipment = free
        ? p.custom
          ? "Вернуть свой комплект"
          : "Собрать свой комплект"
        : r.schools.map((i) => schools[i][0]).join(" · ");
      const gear = free
        ? "Любое оружие и гаджеты"
        : wrists[id] + "　·　" + stations[id];
      const card = button(
        free ? "roleFree" : "role" + id,
        '<span class="roleTitle">' +
          icon(r.icon) +
          r.name +
          (locked ? icon("lock") : id === p.role ? icon("check") : "") +
          "</span><b>" +
          equipment +
          "</b><span>" +
          gear +
          "</span><small>" +
          (locked ? "Недоступно для бойца «" + info[p.hero][0] + "»" : r.perk) +
          "</small>",
        () => {
          if (!chooseRole(p, id)) return;
          slot = 1;
          persist();
          refresh();
          close();
        },
      );
      card.style.setProperty("--tint", r.tint);
      card.setAttribute("aria-pressed", String(id === p.role));
      card.disabled = locked;
      $("roleGrid").append(card);
    }
    $("roleGrid")
      .querySelector("[aria-pressed=true]")
      .focus({ preventScroll: true });
  };
  for (const [i, [name, trait]] of info.entries()) {
    const btn = button(
      "hero" + i,
      '<img alt="" src="' + portrait[i] + '"><b>' + name + "</b>",
      () => {
        p.hero = i;
        verifyRole();
        persist();
        refresh();
      },
    );
    btn.title = trait;
    btn.style.order = [0, 3, 1, 2][i];
    $("kit").append(btn);
  }
  try {
    cast.skin = localStorage.getItem("sector07.skin") !== "base";
  } catch {
    /* local files may have no persistent storage */
  }
  $("basic").onchange = () => {
    cast.skin = $("basic").checked;
    try {
      localStorage.setItem("sector07.skin", cast.skin ? "named" : "base");
    } catch {}
    refresh();
  };
  for (const [j, el] of [...$("sidearms").children].entries()) {
    el.title = "Выбрать слот " + (j + 1);
    el.onclick = () => {
      setSlot(j + 1);
      showLibrary({ weaponOnly: true });
    };
  }
  $("presets").prepend(iconNode("slots"));
  $("presets").onclick = presets;
  function presets() {
    pop(
      "kits",
      "Комплекты",
      "<p>При несовместимом классе сохранённое снаряжение перейдёт в свободный комплект.</p>",
    );
    p.presets.forEach((entry, i) => {
      const row = document.createElement("div");
      row.className = "preset row";
      const k = entry?.kit;
      row.innerHTML =
        "<div><b>0" +
        (i + 1) +
        "　 " +
        (k ? roleInfo(entry.role).name : "Пустой слот") +
        "</b><small>" +
        (k
          ? [modelName(k, k.main), k.wrist, k.device].join(" · ")
          : "Сохраните текущее снаряжение") +
        "</small></div>";
      row.append(
        button("save" + i, k ? "Обновить" : "Сохранить", () => {
          saveKit(p, i);
          persist();
          presets();
          toast("Комплект сохранён");
        }),
      );
      const use = button(
        "apply" + i,
        "Надеть",
        () => {
          useKit(p, i);
          if (p.role !== entry.role)
            toast("Класс недоступен • Выбран свободный комплект");
          slot = 1;
          persist();
          refresh();
          close();
        },
        "primary",
      );
      use.disabled = !k;
      row.append(use);
      panel.append(row);
    });
  }
  function refresh() {
    const level = getLevel(p.levelId),
      rule = rules[p.gameType];
    $("rules").innerHTML =
      icon("map") +
      "<span><small>Карта</small><b>" +
      level.name +
      "</b></span>" +
      icon("down");
    $("modePicker").innerHTML =
      icon(rule.icon) +
      "<span><small>Режим боя</small><b>" +
      rule.name +
      "</b></span>" +
      icon("down");
    const goals = {
      team: "Наберите больше устранений",
      duel: "Устраните соперника больше раз",
      team3: "Наберите больше устранений",
      domination: "Займите точки и наберите 1 000 очков",
      crystal: "Доставьте кристаллы на 100 очков",
      crystal3: "Доставьте кристаллы на 100 очков",
      artifact: "Удерживайте артефакт до 100 очков",
      survival: "Отбейте 5 волн и уничтожьте «Колосс»",
      annihilation: "Выиграйте 3 раунда без возрождений",
    };
    $("briefing").innerHTML =
      "<b>" +
      formatMode(p.gameType) +
      "　·　" +
      (p.gameType === "survival" ? difficulties[p.difficulty] : "С ботами") +
      "</b><span>" +
      goals[p.gameType] +
      "</span>";
    $("editName").innerHTML = "<span></span>" + icon("pencil");
    $("editName").firstElementChild.textContent = p.callsign || "Позывной";
    $("learnNow").innerHTML =
      icon("bolt") +
      "Навыки бойца" +
      (available(p) + (p.role === FREE ? 0 : classPoints(p, p.role))
        ? "　·　Есть очки"
        : "") +
      icon("next");
    const h = p.hero,
      r = rank(p.xp),
      s = spec(p);
    $("level").innerHTML =
      "<b>" +
      r.level +
      "</b><div>" +
      (r.level === 16
        ? "Макс. уровень"
        : r.current + " / " + r.need + " опыта") +
      meter(r.current, r.need) +
      "</div>";
    $("wallet").innerHTML = cost(p.credits);
    $("skillBadge").textContent =
      available(p) + (p.role === FREE ? 0 : classPoints(p, p.role)) || "";
    $("claimBadge").textContent =
      contracts.filter((_, i) => contractProgress(p, i).ready).length || "";
    $("basic").checked = cast.skin;
    $("title").textContent = info[h][0];
    $("trait").innerHTML =
      icon(["jet", "leap", "dart", "shield"][h]) +
      ["Механические крылья", "Двойной прыжок", "Рывок", "Антигравитация"][h];
    $("tip").textContent = info[h][2];
    const role = roleInfo(p.role);
    $("roleChange").style.setProperty("--tint", role.tint);
    $("roleChange").innerHTML =
      icon(role.icon) +
      "<span><small>Класс</small><b>" +
      role.name +
      "</b></span><span>" +
      role.perk +
      "</span>" +
      icon("next");
    const w = selected();
    rack(p.kit).forEach((weapon, j) => {
      const btn = $("sidearms").children[j],
        name = modelName(p.kit, weapon);
      const gun = model(p.kit, weapon);
      btn.innerHTML =
        "<i>" +
        (j + 1) +
        "</i><small>" +
        ["Основное", "Пистолет", "Ближний бой", "Запасное", "Запасное"][j] +
        "</small><img alt=''><b></b>" +
        icon("next");
      btn.querySelector("img").src = preview(weapon, gun);
      btn.querySelector("b").textContent = name;
      btn.title = "Сменить оружие · " + name;
      const item = weaponItem(weapon, gun);
      btn.title +=
        " • " +
        item.id +
        " «" +
        item.title +
        "»" +
        (cast.skin ? " • " + item.skin : "");
      btn.setAttribute(
        "aria-label",
        "Сменить оружие в слоте " + (j + 1) + " · " + name,
      );
    });
    for (const [key, g, id] of [
      ["wristId", "wrist", "ПКМ"],
      ["deviceId", "device", "G"],
    ]) {
      const btn = $(key),
        item = hardware.get(p.kit.gear[g]);
      btn.innerHTML =
        icon(roles[p.kit[key]].icon) +
        "<span><small>" +
        id +
        "　" +
        (g === "wrist" ? "Наручное" : "Установка") +
        "</small><b></b></span>" +
        icon("next");
      btn.querySelector("b").textContent = item?.name ?? p.kit[g];
      btn.title = item?.name ?? p.kit[g];
    }
    $("locker").innerHTML = icon("armor") + "Броня и импланты" + icon("next");
    $("stats").innerHTML = [
      ["Здоровье", s.max, "heart"],
      ["Щит", s.cap, "shield"],
      [
        w === 5 ? "Заряд щита" : "Урон",
        Math.abs(weaponDamage(h, w, s)).toLocaleString("ru", {
          maximumFractionDigits: 1,
        }),
        "aim",
      ],
      ["Скорость", s.pace, "speed"],
    ]
      .map(
        ([n, val, id]) =>
          "<div><small>" +
          n +
          "</small><strong>" +
          icon(id) +
          val +
          "</strong></div>",
      )
      .join("");
    [$("kit"), $("sidearms")].forEach((list, k) =>
      [...list.children].forEach((el, i) => {
        const yes = i === (k ? slot - 1 : h);
        el.classList.toggle("on", yes);
        el.setAttribute("aria-pressed", String(yes));
      }),
    );
    if (tab === 1) skills();
    if (tab === 2) market();
    if (tab === 3) jobs();
  }
  function roleSkills() {
    const role = roleInfo(p.role);
    const id = p.role;
    const level = classLevel(p.classXP[id]);
    pop(
      "classSkills",
      role.name + " • Ур. " + level.level,
      '<p id="xpLine"></p><div id="schools"></div>',
    );
    $("xpLine").textContent =
      (level.level === 26
        ? "Максимальный уровень"
        : level.current + " / " + level.need + " опыта класса") +
      "　•　Свободно очков " +
      classPoints(p, id);
    for (const [row, index] of role.schools.entries()) {
      const [branch, ...skills] = schools[index],
        col = document.createElement("section");
      col.innerHTML = "<h3>" + branch + "</h3>";
      for (const [j, [name, effect, symbol]] of skills.entries()) {
        const k = 3 * row + j,
          n = p.training[id][k];
        const [title, description] =
          id === 2 && k === 2
            ? ["Контузия", "Химзащита +4% · Шанс оглушения гранатой до +20%"]
            : id === 3 && k === 2
              ? [
                  "Разряд",
                  "Физзащита +4% · При потере щита +20% к шансу обездвижить врага",
                ]
              : id === 3 && k === 5
                ? ["Барьер", "Химзащита +4% · Купол замедляет врагов ещё на 6%"]
                : [name, effect];
        const b = button(
          "classSkill" + k,
          icon(symbol) +
            "<span><b>" +
            title +
            "</b><small>" +
            description +
            "</small></span><em>" +
            n +
            "/3</em>",
          () => {
            if (learn(p, id, k)) {
              persist();
              refresh();
              roleSkills();
            }
          },
        );
        b.classList.toggle("learned", n > 0);
        b.disabled = n === 3 || !classPoints(p, id);
        col.append(b);
      }
      $("schools").append(col);
    }
    const active = spec(p).actions;
    const desc = document.createElement("p");
    desc.className = "guide";
    desc.textContent =
      "Первый навык каждой школы усиливает Z (форсаж оружия, ур. " +
      active[0] +
      "), второй — X (защита и восстановление, ур. " +
      active[1] +
      "). Максимум 3 уровня.";
    panel.append(desc);
    panel.append(
      button("refundClass", "Сбросить очки класса", () => {
        p.training[id].fill(0);
        persist();
        refresh();
        roleSkills();
      }),
      button("doneClass", "Готово", close, "primary"),
    );
  }
  function skills() {
    const h = p.hero,
      tree = $("train"),
      points = available(p),
      skills = p.skills[h];
    tree.innerHTML =
      '<div class="row"><h2>Навыки</h2><button class="link" id="backHero">' +
      info[h][0] +
      '　↗</button></div><div class="row intro"><p>Свободных очков　<em>' +
      points +
      '</em>　 /　 По одному за уровень</p><button id="refund">Сбросить бесплатно</button></div>';
    if (p.role !== FREE) {
      const schoolButton = button(
        "schoolButton",
        "Школы • " + roleInfo(p.role).name + "　+" + classPoints(p, p.role),
        roleSkills,
        "link",
      );
      tree.querySelector(".row").insertBefore(schoolButton, $("backHero"));
    }
    $("backHero").onclick = () => switchTab(0);
    $("refund").onclick = () => {
      skills.fill(0);
      persist();
      refresh();
    };
    $("refund").disabled = !skills.some(Boolean);
    for (const [i, label] of branches.entries()) {
      const line = document.createElement("div");
      line.className = "branch";
      line.innerHTML = "<span>" + label + "</span>";
      for (const id of [i * 2, i * 2 + 1]) {
        const [name, effect, symbol] = id === 3 ? mobility[h] : perks[id],
          n = skills[id],
          lock = id % 2 && skills[id - 1] < 2;
        const b = button(
          "perk" + id,
          icon(symbol) +
            "<div><b>" +
            name +
            "</b><small>" +
            (lock ? "Сначала 2 очка слева" : effect) +
            "</small></div><strong>" +
            n +
            "/3</strong>" +
            (lock ? icon("lock") : "<i>+</i>"),
          () => {
            if (train(p, id)) {
              persist();
              refresh();
              toast(name + "　" + (n + 1) + " / 3");
            }
          },
          "perk" + (n ? " learned" : ""),
        );
        b.disabled = !points || n === 3 || !!lock;
        b.title = effect + " за каждое очко";
        line.append(b);
      }
      tree.append(line);
    }
    tree.insertAdjacentHTML(
      "beforeend",
      "<small>Каждый боец распределяет очки независимо. Бонус указан за одно очко.</small>",
    );
  }
  function market() {
    const shop = $("store");
    const slots = p.equipped.filter((id) => catalog[id][1] === 0);
    shop.innerHTML =
      '<div class="row"><h2>Магазин</h2><b>Импланты　<em>' +
      slots.length +
      ' / 4</em></b></div><div class="sub"></div><div class="products"></div>';
    types.forEach((label, i) =>
      shop.querySelector(".sub").append(
        button(
          "cat" + i,
          label,
          () => {
            category = i;
            tryDye = null;
            market();
          },
          category === i ? "on" : "",
        ),
      ),
    );
    const list = shop.querySelector(".products");
    catalog.forEach(([name, type, price, effect, symbol, palette], id) => {
      if (type !== category) return;
      const owned = p.owned.includes(id),
        used = p.equipped.includes(id);
      const full = type === 0 && slots.length >= 4 && !used;
      const row = document.createElement("div");
      row.className = "product" + (used ? " fitted" : "");
      const description =
        id === 3
          ? p.hero === 1
            ? "Прыжок от стены и второй прыжок +5%"
            : "Восстановление энергии +15%"
          : effect;
      row.innerHTML =
        '<div class="row"><span class="productArt">' +
        icon(symbol) +
        "</span><div><b>" +
        name +
        "</b><small>" +
        description +
        "</small></div></div>";
      if (palette) {
        const art = row.querySelector(".productArt");
        art.style.background =
          "linear-gradient(120deg,#" +
          palette[0].toString(16).padStart(6, "0") +
          " 64%,#" +
          palette[1].toString(16).padStart(6, "0") +
          " 64%)";
        art.style.color = "#fff";
        row.append(
          button(
            "try" + id,
            tryDye === id ? "Вернуть" : "Примерить",
            () => {
              tryDye = tryDye === id ? null : id;
              market();
            },
            "try",
          ),
        );
      }
      const action = button(
        "item" + id,
        owned
          ? used
            ? icon("check") + " Снять"
            : full
              ? "Слоты заняты"
              : "Надеть"
          : "Купить　" + cost(price),
        () => {
          if (owned ? toggleItem(p, id) : buy(p, id)) {
            tryDye = null;
            persist();
            refresh();
            toast(
              name +
                "　 /　 " +
                (used
                  ? "Снято"
                  : full
                    ? "Куплено, освободите слот"
                    : owned
                      ? "Надето"
                      : "Куплено и надето"),
            );
          }
        },
        owned ? "owned" : "purchase",
      );
      action.disabled = owned ? full : price > p.credits;
      if (action.disabled)
        action.title = owned
          ? "Снимите один из имплантов"
          : "Не хватает " + (price - p.credits) + " кредитов";
      row.append(action);
      list.append(row);
    });
    shop.insertAdjacentHTML(
      "beforeend",
      "<small>" +
        [
          "До четырёх разных имплантов. Покупки общие для всех бойцов.",
          "На любое основное оружие можно поставить один купленный модуль.",
          "Окраска меняет броню и подсветку. Характеристики сохраняются.",
        ][category] +
        "</small>",
    );
  }
  function jobs() {
    const s = p.stats;
    $("jobs").innerHTML =
      '<div><h2>Контракты</h2><p>Заберите награду за выполненное задание. Повторяемые контракты обновятся.</p><div id="missions"></div></div><div id="service"><h3>Личное дело</h3><div class="details">' +
      [
        ["Бои", s.matches],
        ["Победы", s.wins],
        ["Устр.", s.kills],
        ["Помощь", fmt(s.support)],
        ["Точность", Math.round((s.hits * 100) / Math.max(1, s.shots)) + "%"],
      ]
        .map(
          ([key, v]) => "<div><small>" + key + "</small><b>" + v + "</b></div>",
        )
        .join("") +
      '</div><h3>Последние бои</h3><div id="records"></div></div>';
    contracts.forEach(([name, desc, , , , again, symbol], i) => {
      const { current, target, reward, done, ready } = contractProgress(p, i);
      const line = document.createElement("div");
      line.className = "mission";
      line.innerHTML =
        icon(symbol) +
        "<div><b>" +
        name +
        (again ? "　" + icon("reload") : "") +
        "</b><small>" +
        desc +
        '</small></div><div class="progress">' +
        fmt(current) +
        " / " +
        fmt(target) +
        meter(current, target) +
        "</div>";
      const take = button(
        "take" + i,
        done
          ? icon("check") + " Получено"
          : (ready ? "Забрать " : "") + cost(reward),
        () => {
          if (claim(p, i)) {
            persist();
            refresh();
            toast("Награда　+" + reward + " кр.");
          }
        },
        ready ? "ready" : "",
      );
      take.disabled = !ready;
      line.append(take);
      $("missions").append(line);
    });
    if (!p.history.length)
      $("records").innerHTML =
        "<p>После первого матча здесь появятся его результат и награды.</p>";
    for (const [i, r] of p.history.entries()) {
      $("records").append(
        button(
          "report" + i,
          '<img src="' +
            portrait[r.hero] +
            '" alt="">' +
            icon(rules[r.gameType].icon) +
            "<b>" +
            outcome(r) +
            "</b><strong>" +
            r.score.join(" : ") +
            "</strong><em>+" +
            r.credits +
            " кр.</em>　›",
          () => report(r, false),
          r.wins ? "won" : "",
        ),
      );
    }
  }
  function report(r, fresh) {
    const details = [
      ["Устранения", r.kills],
      ["Гибели", r.deaths],
      ["Урон", fmt(r.damage)],
      ["Помощь", fmt(r.support)],
      ["Точность", Math.round((100 * r.hits) / Math.max(1, r.shots)) + "%"],
    ];
    if (r.gameType === DOMINATION) details.push(["Захваты", r.captures]);
    pop(
      "report",
      outcome(r) + "　" + r.score.join(" : "),
      "<p>" +
        info[r.hero][0] +
        "　 /　 " +
        roleInfo(r.role).name +
        "　 /　 " +
        rules[r.gameType].name +
        "　 /　 " +
        getLevel(r.levelId).name +
        '</p><div class="details">' +
        details
          .map(
            ([k, v]) => "<div><small>" + k + "</small><b>" + v + "</b></div>",
          )
          .join("") +
        '</div><div class="row reward"><b>+' +
        r.xp +
        " опыта</b><em>+" +
        cost(r.credits) +
        "</em></div><p>" +
        (r.level > r.before
          ? "Новый уровень " +
            r.level +
            "　 /　 Очки навыков +" +
            (r.level - r.before) +
            "　 /　 В награду включено " +
            r.bonus +
            " кр."
          : "Уровень " + r.level + "　 /　 Награда за завершённый матч") +
        (r.assists ? "　•　Содействие " + r.assists : "") +
        (r.friendly ? "　•　Урон своим " + r.friendly : "") +
        (r.gameType === "survival"
          ? "　•　" + difficulties[r.difficulty] + "　•　Волн " + r.waves + "/5"
          : "") +
        (r.returns ? "　•　Возвраты " + r.returns : "") +
        (r.guardArtifact ? "　•　Охрана " + r.guardArtifact / 2 + " с" : "") +
        (objectiveXP(r)
          ? "　•　За цели +" + objectiveXP(r) + " опыта до бонусов"
          : "") +
        "　•　Тир " +
        tierOf(r.before) +
        (r.delivered ? "　•　Доставлено " + r.delivered : "") +
        (r.carried ? "　•　Владение " + r.carried + " с" : "") +
        "</p>",
    );
    if (fresh) {
      panel.append(
        button("rematch", "Ещё бой", play, "primary"),
        button("contracts", "Контракты", () => {
          close();
          switchTab(3);
        }),
        button("back", "В ангар", close),
      );
    }
  }
  function pause(trial) {
    $("menu").hidden = false;
    $("base").hidden = true;
    pop(
      "pause",
      trial ? "Забег на паузе" : "Пауза",
      trial
        ? `<p>Пройдите точки по порядку. Текущее время　<b>${timeLabel(Math.round(trial.elapsed * 1000))}</b></p>
      <div class="guide"><kbd>A / D</kbd> Бег　<kbd>Пробел</kbd> Прыжок　<kbd>S</kbd> Пригнуться</div><p>Удерживайте M для просмотра карты. Нажмите T во время забега, чтобы начать заново.</p>`
        : hints +
            "<p>" +
            rules[p.gameType].detail +
            "</p>" +
            '<p class="guide">При выходе до конца матча награды не начисляются.</p>',
    );
    panel.append(
      button("resume", "Продолжить", resume, "primary"),
      button("leave", trial ? "В ангар" : "Выйти из матча", leave),
    );
  }
  // A mouse click should not consume the next Enter shortcut.
  document.addEventListener("click", (event) => {
    if (event.detail > 0)
      event.target.closest("button,input[type=checkbox]")?.blur();
  });
  persist();
  switchTab(0);
  if (!saved) toast("Хранилище недоступно. Сохраните профиль через настройки.");
  return {
    hide,
    pause,
    lobby() {
      close();
      $("menu").hidden = false;
      switchTab(0);
    },
    get trialBest() {
      return p.trials[keyFor(getLevel(p.levelId), p.hero)];
    },
    finish(state) {
      if (state.trial) return trialReport(state);
      const result = settle(p, state);
      if (!result) {
        close();
        $("menu").hidden = false;
        switchTab(0);
        return;
      }
      persist();
      $("menu").hidden = false;
      switchTab(0);
      report(result, true);
      if (!saved)
        toast("Скачайте профиль в настройках, чтобы не потерять прогресс");
    },
    setMute(mute) {
      $("sound").textContent = mute ? "Звук выключен" : "Звук включён";
    },
    get hero() {
      return p.hero;
    },
    get levelId() {
      return p.levelId;
    },
    get gameType() {
      return p.gameType;
    },
    get history() {
      return p.history;
    },
    get kit() {
      return p.kit;
    },
    get bonus() {
      const presets = p.presets.flatMap((entry, i) => {
        if (!entry) return [];
        const copy = { ...p };
        useKit(copy, i);
        return [{ kit: copy.kit, bonus: spec(copy), number: i + 1 }];
      });
      return { ...spec(p), presets };
    },
    get options() {
      const bonus = spec(p);
      if (tryDye != null) bonus.style = tryDye;
      return {
        ...p.kit,
        center: tab === 0,
        shopping: tab === 1 || tab === 2,
        previewSlot: slot,
        bonus,
        reloadFactor: bonus.reloadFactor * (slot === 1 ? bonus.mainReload : 1),
      };
    },
    key(code) {
      if (dialog) {
        if (code === "Escape")
          $("backDialog").hidden ? close() : $("backDialog").click();
        return;
      }
      if (code === "Escape") switchTab(0);
      if (code === "Enter") play();
      if (/^Digit[12345]$/.test(code) && tab === 0) setSlot(+code.at(-1));
    },
  };
}

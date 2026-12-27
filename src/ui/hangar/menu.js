import { familyNames } from "../../game/equipment/arsenal.js";
import { bindModes, formatMode } from "./modes.js";
import { bindInventory } from "../inventory/dialogs.js";
import { bindTransfer } from "../settings/transfer.js";
import { metaViews } from "./meta-ui.js";
import {
  enableMeta,
  accountRank,
  heroRank,
  crateCount,
  rotate,
  daily,
  weekly,
} from "../../game/progression/meta.js";
import { training } from "./training.js";
import { reports } from "./reports.js";
import { $, cost, meter, button } from "../components/dom.js";
import { cast, slots, weaponItem } from "../../data/cast.js";
import { studioImage } from "../../resources/images.js";
import { keyFor, timeLabel } from "../../game/modes/trial.js";
import { preview } from "../components/previews.js";
import { awards } from "../../game/progression/decorations.js";
import { difficulties } from "../../game/modes/rounds.js";
import { hardware } from "../../game/equipment/equipment.js";
import { bindAudio } from "../../audio/audio.js";
import { model, modelName, rack } from "../../game/equipment/arsenal.js";
import {
  schools,
  points as classPoints,
} from "../../game/characters/schools.js";
import { getLevel } from "../../data/levels.js";
import { info, stations, wrists } from "../../data/data.js";
import {
  initial,
  freshProfile,
  restore,
  rank,
  spec,
  available,
  contracts,
  contractProgress,
  settle,
  weaponDamage,
  saveKit,
  useKit,
} from "../../game/progression/career.js";
import { icon } from "../components/icons.js";
import { rules } from "../../game/modes/domination.js";
import {
  FREE,
  roles,
  roleInfo,
  allowed,
  chooseRole,
  checkGear,
} from "../../game/characters/classes.js";

const portrait = slots.map(studioImage);
const key = "sector07.career.v14";
const pages = [
  "hangar",
  "train",
  "store",
  "jobs",
  "armory",
  "loot",
  "season",
  "collection",
];
const controls = [
  ["A / D", "Движение"],
  ["ЛКМ", "Огонь или удар"],
  ["W / Пробел", "Прыжок и манёвр"],
  ["ПКМ / F", "Наручное устройство"],
  ["S / C", "Присесть и пройти под вентиляцией"],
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
export function hangar({ play, leave, resume, audio, platform, onPreview }) {
  let p = freshProfile(),
    tab = 0,
    slot = 1,
    timeout,
    dialog = "",
    saved = true;
  const panel = $("body");
  const shopState = { category: 0, tryDye: null };
  const actions = {
    get p() {
      return p;
    },
    get slot() {
      return slot;
    },
    get saved() {
      return saved;
    },
    panel,
    pop,
    persist,
    refresh,
    close,
    switchTab,
    toast,
    portrait,
    play,
    shopState,
    showReport: (r) => reports(actions).report(r, false),
    previewDye(id) {
      switchTab(0);
      shopState.tryDye = id;
      refresh();
    },
  };
  const meta = metaViews(actions);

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
      platform.storage.getItem(key) ??
      platform.storage.getItem("sector07.career.v13") ??
      platform.storage.getItem("sector07.career.v12") ??
      platform.storage.getItem("sector07.career.v11") ??
      platform.storage.getItem("sector07.career.v10") ??
      platform.storage.getItem("sector07.career.v9") ??
      platform.storage.getItem("sector07.career.v8") ??
      platform.storage.getItem("sector07.career.v4");
    if (old) p = restore(JSON.parse(old));
    else {
      const legacy = platform.storage.getItem("dock3kit");
      if (legacy) p = initial(JSON.parse(legacy));
      else p.levelId = "ridge";
    }
  } catch {
    p = freshProfile();
    p.levelId = "ridge";
    saved = false;
  }
  if (!p.meta) enableMeta(p);
  function persist() {
    try {
      platform.storage.setItem(key, JSON.stringify(p));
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
    shopState.tryDye = null;
    pages.forEach((name, i) => {
      $(name).hidden = i !== n;
      $("nav").children[i].classList.toggle("on", i === n);
    });
    $("viewer").hidden = n !== 0;
    $("inspect").hidden = n !== 0;
    $("turntable").hidden = n > 1;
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
  $("dyePreview").onclick = () => switchTab(2);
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
  bindAudio(platform.storage);
  const selected = () => rack(p.kit)[slot - 1];
  function backTo(fn) {
    $("backDialog").hidden = false;
    $("backDialog").onclick = fn;
  }
  const showLibrary = bindInventory(actions, {
    selected,
    selectSlot: (n) => {
      slot = n;
    },
    backTo,
  });
  const trialReport = bindModes(actions);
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
  $("go").onclick = play;
  $("sound").onclick = audio;
  bindTransfer({
    platform,
    toast,
    panel,
    pop,
    close,
    profile: () => p,
    replace(next) {
      p = next;
      if (!p.meta) enableMeta(p);
      slot = 1;
      persist();
      close();
      switchTab(0);
    },
  });
  function iconNode(id) {
    const el = document.createElement("span");
    el.innerHTML = icon(id);
    return el;
  }
  function verifyRole() {
    if (!checkGear(p)) toast("Выбран штурмовик • Комплект адаптирован к бойцу");
  }
  $("roleChange").onclick = () => {
    pop(
      "roles",
      "Боевой класс",
      "<p>" +
        info[p.hero][0] +
        '　 /　 Класс задаёт гаджеты, школы и доступные семейства всех трёх основных оружейных слотов. Пистолет и ближний бой доступны всем.</p><div id="roleGrid"></div>',
    );
    for (const id of roles.keys()) {
      const r = roleInfo(id),
        locked = !allowed(p.hero, id);
      const equipment = r.schools.map((i) => schools[i][0]).join(" · ");
      const gear = wrists[id] + "　·　" + stations[id];
      const card = button(
        "role" + id,
        '<span class="roleTitle">' +
          icon(r.icon) +
          r.name +
          (locked ? icon("lock") : id === p.role ? icon("check") : "") +
          "</span><b>" +
          equipment +
          "</b><span>" +
          gear +
          "</span><small>" +
          r.weapons.map((w) => familyNames[w]).join(" · ") +
          "<br>" +
          (locked ? "Недоступно для бойца «" + info[p.hero][0] + "»" : r.perk) +
          "</small>",
        () => {
          const previous = rack(p.kit).join(",");
          if (!chooseRole(p, id)) return;
          slot = 1;
          persist();
          refresh();
          close();
          if (previous !== rack(p.kit).join(","))
            toast("Комплект адаптирован к классу");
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
    cast.skin = platform.storage.getItem("sector07.skin") === "named";
  } catch {
    /* local files may have no persistent storage */
  }
  $("basic").onchange = () => {
    cast.skin = $("basic").checked;
    try {
      platform.storage.setItem("sector07.skin", cast.skin ? "named" : "base");
    } catch {}
    refresh();
  };
  for (const [j, el] of [...$("sidearms").children].entries()) {
    el.title = "Выбрать слот " + (j + 1);
    el.onclick = () => {
      setSlot(j + 1);
      meta.armory(j + 1);
    };
  }
  $("arsenal").onclick = () => meta.armory(slot);
  $("presets").prepend(iconNode("slots"));
  $("presets").onclick = presets;
  function presets() {
    pop(
      "kits",
      "Комплекты",
      "<p>Комплект можно надеть только бойцом, которому доступен его класс.</p>",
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
          if (!useKit(p, i)) {
            toast("Этот класс недоступен выбранному бойцу");
            return;
          }
          slot = 1;
          persist();
          refresh();
          close();
        },
        "primary",
      );
      use.disabled = !k || !allowed(p.hero, entry.role);
      row.append(use);
      panel.append(row);
    });
  }
  function refresh() {
    rotate(p);
    $("dyePreview").hidden = shopState.tryDye === null;
    if (shopState.tryDye !== null)
      $("dyePreview").textContent = "Примерка · Вернуться в магазин";
    queueMicrotask(onPreview);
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
      r = accountRank(p),
      s = spec(p);
    $("level").innerHTML =
      "<b>" +
      r.level +
      "</b><div>" +
      (r.level === 60
        ? "Макс. уровень"
        : r.current + " / " + r.need + " опыта") +
      meter(r.current, r.need) +
      "</div>";
    $("wallet").innerHTML =
      '<span class="wallet-unit">К <b>' +
      p.credits +
      '</b></span><span class="wallet-unit teal">Т <b>' +
      p.meta.components +
      '</b></span><span class="wallet-unit gem">◆ <b>' +
      p.meta.crystals +
      "</b></span>";
    $("crateBadge").textContent = crateCount(p) || "";
    $("skillBadge").textContent =
      available(p) + (p.role === FREE ? 0 : classPoints(p, p.role)) || "";
    $("claimBadge").textContent =
      [
        ["daily", daily],
        ["weekly", weekly],
      ].reduce(
        (n, [type, defs]) =>
          n +
          defs.filter(
            (d, i) =>
              !p.meta[type].claimed[i] && p.meta[type].progress[i] >= d[3],
          ).length,
        0,
      ) || "";
    $("basic").checked = cast.skin;
    $("title").textContent = info[h][0];
    $("title").dataset.level = "УР. " + heroRank(p).level;
    $("title").setAttribute(
      "aria-label",
      info[h][0] + ", уровень " + heroRank(p).level,
    );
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
    if (tab === 1) training(actions);
    meta.draw(tab);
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
      reports(actions).report(result, true);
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
        if (!useKit(copy, i)) return [];
        return [{ kit: copy.kit, bonus: spec(copy), number: i + 1 }];
      });
      return { ...spec(p), presets };
    },
    get options() {
      const bonus = spec(p);
      if (shopState.tryDye != null) bonus.style = shopState.tryDye;
      return {
        ...p.kit,
        center: tab === 0,
        shopping: tab === 1,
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

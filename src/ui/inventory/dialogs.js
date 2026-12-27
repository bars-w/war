import { acquireGear, equipVariant } from "../../game/progression/meta.js";
import { $, button } from "../components/dom.js";
import {
  slotNames,
  hardware,
  equipGear,
  equipmentStats,
} from "../../game/equipment/equipment.js";
import {
  arm,
  modelName,
  rack,
  familyNames,
} from "../../game/equipment/arsenal.js";
import { library } from "../inventory/library.js";
import { stations, wrists, loadout } from "../../data/data.js";
import { spec } from "../../game/progression/career.js";
import { icon } from "../components/icons.js";
import { roles, checkGear } from "../../game/characters/classes.js";

export function bindInventory(state, { selected, selectSlot, backTo }) {
  const { pop, persist, refresh, close, switchTab, panel, toast } = state;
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
      state.p.kit,
      selected(),
      (id, w, dest) => {
        if (w == null) {
          const g = hardware.get(id),
            removed = state.p.kit.gear[g.socket] === id;
          if (
            state.p.meta &&
            !removed &&
            g.role != null &&
            g.role !== state.p.role
          ) {
            toast("Гаджет другого класса");
            return;
          }
          if (state.p.meta && !removed && !acquireGear(state.p, id)) {
            toast("Недостаточно кредитов");
            return;
          }
          state.p.kit = loadout(equipGear(state.p.kit, id));
          const unlocked = !checkGear(state.p);
          complete();
          toast(
            (unlocked ? "Комплект адаптирован　·　" : "") +
              (removed ? "Снято　" : "Надето　") +
              g.name,
          );
        } else {
          if (
            !(state.p.meta
              ? equipVariant(state.p, id, dest)
              : arm(state.p.kit, id, dest))
          )
            return;
          selectSlot(dest);
          complete();
          toast("Слот " + dest + "　·　" + modelName(state.p.kit, w));
        }
      },
      state.slot,
      { socket, weaponOnly, profile: state.p },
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
    $("callsign").value = state.p.callsign;
    $("callsign").focus();
    $("callsign").oninput = (e) => {
      e.target.value = e.target.value.replace(/[^а-яА-ЯёЁa-zA-Z0-9_-]/g, "");
    };
    $("finishKit").onclick = () => {
      state.p.callsign = $("callsign").value.trim();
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
    const stats = equipmentStats(state.p.kit),
      b = spec(state.p);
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
    for (const w of rack(state.p.kit))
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
      const id = state.p.kit.gear[socket],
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
          state.p.kit = loadout(equipGear(state.p.kit, id));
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
      '<p>Гаджеты закреплены за боевым классом. Для другого семейства смените класс в ангаре.</p><div id="families"></div>',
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
          (state.p.role === id ? icon("check") : ""),
        () => {
          if (state.p.meta && id !== state.p.role) return;
          const gear = { ...state.p.kit.gear };
          delete gear[socket];
          state.p.kit = loadout({ ...state.p.kit, [field]: id, gear });
          const changes = !checkGear(state.p);
          persist();
          refresh();
          close();
          if (changes) toast("Комплект адаптирован к классу");
        },
      );
      row.setAttribute("aria-pressed", String(state.p.kit[field] === id));
      row.disabled = !!state.p.meta && id !== state.p.role;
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
  return showLibrary;
}

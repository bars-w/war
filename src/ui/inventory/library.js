import { permitsSlot } from "../../game/equipment/access.js";
import { gearPrice } from "../../game/progression/meta.js";
import { icon } from "../components/icons.js";
import { preview } from "../components/previews.js";
import { spec } from "../../game/progression/career.js";
import { loadout } from "../../data/data.js";
import {
  fitsMod,
  fitsCharge,
  modifyGun,
  equipGear,
  hardware,
  hardwareLabel,
} from "../../game/equipment/equipment.js";
import {
  rack,
  items,
  group,
  modelName,
  familyNames,
  playable,
  byId,
  weaponSlot,
  technology,
} from "../../game/equipment/arsenal.js";
const lower = (s) => s.toLocaleLowerCase("ru").replaceAll("ё", "е");
const rows = items.map((item) => ({
  ...item,
  g: group(item.ID),
  gun: byId.get(item.ID),
  key: lower([item.ID, item.NAME_RU, item.NAME_EN].join(" ")),
}));
const categories = ["Все предметы", ...new Set(rows.map((i) => i.g))];
const num = (n) => n.toLocaleString("ru", { maximumFractionDigits: 3 });
const el = (tag, txt, cls = "") => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = txt;
  return e;
};
export function library(
  pop,
  kit,
  selected,
  onEquip,
  selectedSlot = 1,
  { socket, weaponOnly, profile } = {},
) {
  const linked = socket
    ? [...hardware.values()].find((g) => g.socket === socket)
    : null;
  const initialId = linked ? (kit.gear[socket] ?? linked.id) : null;
  const familySlot = selectedSlot === 2 ? 4 : selectedSlot === 3 ? 9 : null;
  pop(
    "arsenal",
    linked
      ? linked.label
      : weaponOnly
        ? "Оружие · Слот " + selectedSlot
        : "Арсенал",
    `<section id="library">
 <div class="filters"><input id="findItem" type="search" autocomplete="off" placeholder="Поиск по названию или ID" aria-label="Найти предмет">
 <select id="group" aria-label="Категория"></select><select id="family" aria-label="Семейство оружия"></select>
 <select id="sort" aria-label="Сортировка"><option>По уровню</option><option>По редкости</option><option>По названию</option><option>По номеру</option></select></div>
 <div class="records"><section><div class="row"><small id="found"></small><small>НАЗВАНИЕ　 /　 УРОВЕНЬ</small></div><div id="results"></div></section><div id="itemDetail"></div></div>
 </section>`,
  );
  const $ = (id) => document.getElementById(id);
  const search = $("findItem"),
    groupMenu = $("group"),
    family = $("family"),
    list = $("results"),
    detail = $("itemDetail");
  categories.forEach((g) => groupMenu.add(new Option(g, g)));
  groupMenu.value = initialId ? group(initialId) : "Оружие";
  family.add(new Option("Все виды оружия", ""));
  familyNames.forEach((f, i) => {
    if (
      !weaponOnly ||
      (familySlot === null ? ![4, 9].includes(i) : familySlot === i)
    )
      family.add(new Option(f, i));
  });
  groupMenu.disabled = !!linked || !!weaponOnly;
  if (weaponOnly && familySlot !== null) family.value = String(familySlot);
  let active = initialId ?? kit.models[selected],
    shown = [],
    count = 0;
  function choose(row) {
    active = row.ID;
    list
      .querySelector("[aria-pressed=true]")
      ?.setAttribute("aria-pressed", "false");
    $("entry" + active)?.setAttribute("aria-pressed", "true");
    const slot = row.gun && weaponSlot(row.gun),
      w = row.gun && modifyGun(kit, slot, row.gun);
    const usable = playable(active),
      g = hardware.get(active);
    const head = el("div", "", "row");
    head.append(
      el("small", row.g + "    /    " + row.ID),
      el(
        "small",
        w ? "РЕДКОСТЬ  " + w.Rarity + " / 5" : g ? "СНАРЯЖЕНИЕ" : "СПРАВОЧНИК",
      ),
    );
    detail.replaceChildren(
      head,
      el("h3", row.NAME_RU || row.NAME_EN || "Предмет " + active),
    );
    if (w && usable) {
      const currentFamily =
        rack(kit)[
          slot === 9
            ? 2
            : slot === 4
              ? 1
              : selectedSlot >= 4
                ? selectedSlot - 1
                : 0
        ];
      const currentGun = modifyGun(
        kit,
        currentFamily,
        byId.get(kit.models[currentFamily]),
      );
      const picture = el("img", "", "previewGun");
      picture.src = preview(slot, w);
      picture.alt = familyNames[slot];
      detail.append(picture);
      detail.append(
        el(
          "small",
          familyNames[slot] +
            "   •   " +
            technology[w.Technology] +
            "   •   Ур. " +
            w.Level,
        ),
      );
      const grid = el("div", "", "metrics");
      for (const [name, value] of [
        [w.Damage < 0 ? "Щит" : "Урон", num(Math.abs(w.Damage))],
        ["Интервал", num(w.FireRate) + " с"],
        ["Магазин", w.ClipSize],
        ["Перезарядка", num(w.ReloadTime) + " с"],
        ["Дальность", w.Range],
        ["Скорость", w.BulletSpeed],
        ["Вес", w.Weight],
        ["Плотность", w.Density],
      ]) {
        const metric = el("div", "");
        metric.append(el("small", name), el("strong", value));
        grid.append(metric);
      }
      detail.append(grid);
      if (usable && currentGun.TypeId !== w.TypeId) {
        const compare = el("div", "", "compare");
        for (const [key, label, invert] of [
          ["Damage", w.Damage < 0 ? "Щит" : "Урон", false],
          ["Range", "Дальность", false],
          ["ReloadTime", "Перезарядка", true],
        ]) {
          if (key === "Damage" && w.Damage < 0 !== currentGun.Damage < 0)
            continue;
          const diff = +(Math.abs(w[key]) - Math.abs(currentGun[key])).toFixed(
            2,
          );
          if (!diff) continue;
          compare.append(
            el(
              "small",
              label +
                " " +
                (diff > 0 ? "+" : "") +
                num(diff) +
                (invert ? " с" : ""),
              diff > 0 !== invert ? "better" : "worse",
            ),
          );
        }
        if (compare.children.length) detail.insertBefore(compare, grid);
      }
    }
    const desc = el(
      "p",
      row.DESC_RU || row.DESC_EN || row.NAME_EN || "Описание отсутствует.",
    );
    detail.append(desc);
    if (usable) {
      const dest =
        slot === 9 ? 3 : slot === 4 ? 2 : selectedSlot >= 4 ? selectedSlot : 1;
      const current = rack(kit)[dest - 1];
      const equipped = current === slot && kit.models[slot] === active;
      const label =
        slot === 9
          ? "3  /  Ближний бой"
          : slot === 4
            ? "2  /  Пистолет"
            : dest === 1
              ? "1  /  Основное"
              : dest + "  /  Запасное";
      detail.append(
        el("small", "Сейчас в слоте   ·   " + modelName(kit, current)),
      );
      const btn = el(
        "button",
        equipped ? "Установлено   ·   " + label : "Взять   ·   " + label,
        "primary",
      );
      btn.id = "equip";
      const permitted =
        !profile?.meta ||
        (profile.meta.owned.includes(row.ID) &&
          permitsSlot(profile.role, slot, dest));
      btn.disabled = equipped || !permitted;
      if (!permitted)
        btn.textContent = "Недоступно этому классу или не получено";
      btn.onclick = () => onEquip(row.ID, slot, dest);
      detail.append(btn);
    } else if (g) {
      const badge = el("div", "", "gearBadge");
      badge.innerHTML = icon(
        {
          s120: "helmet",
          s130: "shield",
          s140: "armor",
          s150: "watch",
          s180: "pack",
          s190: "boot",
          s168: "helmet",
          s169: "paint",
          mod: "gear",
        }[g.socket] ?? "bolt",
      );
      detail.insertBefore(badge, desc);
      const installed = kit.gear[g.socket],
        active = installed === row.ID;
      detail.append(
        el("small", hardwareLabel(g)),
        el("strong", g.text, "gearStat"),
      );
      const chargeOk =
        fitsCharge(g, kit) &&
        (!profile?.meta || g.role == null || g.role === profile.role);
      const compatible =
        g.socket === "mod"
          ? rack(kit)
              .map((w, i) =>
                fitsMod(g, w, byId.get(kit.models[w])) ? i + 1 : null,
              )
              .filter(Boolean)
          : null;
      if (compatible)
        detail.append(
          el(
            "small",
            compatible.length
              ? "Подходящие слоты　" + compatible.join(", ")
              : "Сейчас нет совместимого оружия. Смените оружие или выберите другой модуль.",
            compatible.length ? "change" : "warning",
          ),
        );
      if (profile && chargeOk) {
        const next = loadout(equipGear(kit, g.id));
        const before = spec(profile),
          after = spec({ ...profile, kit: next });
        const changes = [];
        for (const [key, name] of [
          ["cap", "Щит"],
          ["pace", "Скорость"],
          ["max", "Здоровье"],
        ])
          if (before[key] !== after[key])
            changes.push(name + " " + before[key] + " → " + after[key]);
        if (changes.length)
          detail.append(el("small", changes.join("　·　"), "change"));
      }
      if (!chargeOk)
        detail.append(
          el(
            "small",
            "Выберите в ангаре гаджет подходящего семейства.",
            "warning",
          ),
        );
      if (
        g.role != null &&
        !["wAmmo", "dAmmo"].includes(g.socket) &&
        g.role !== (g.socket === "wrist" ? kit.wristId : kit.deviceId)
      )
        detail.append(
          el(
            "small",
            "Гаджет другого класса. Для установки выберите соответствующий класс.",
          ),
        );
      if (installed && !active)
        detail.append(
          el("small", "Заменит  ·  " + hardware.get(installed).name),
        );
      const owned = !profile?.meta || profile.meta.gearOwned.includes(row.ID);
      const price = gearPrice(row.ID);
      const btn = el(
        "button",
        active
          ? "Снять"
          : owned
            ? "Установить"
            : "Купить и установить · К " + price,
        "primary",
      );
      btn.id = "equip";
      btn.disabled =
        !active &&
        (!chargeOk ||
          compatible?.length === 0 ||
          (!owned && profile.credits < price));
      btn.onclick = () => onEquip(row.ID, null);
      detail.append(btn);
    } else
      detail.append(
        el(
          "small",
          row.ID >= 110000 && row.ID < 120000
            ? "Бонус начисляется за три части одного комплекта."
            : "Справочная запись. Экипировка недоступна.",
        ),
      );
  }
  function more() {
    const fragment = document.createDocumentFragment();
    for (const row of shown.slice(count, count + 60)) {
      const entry = el("button", "", "result");
      entry.id = "entry" + row.ID;
      entry.setAttribute("aria-pressed", String(row.ID === active));
      entry.style.setProperty(
        "--rarity",
        ["#6d8790", "#a3bac7", "#65efad", "#60caff", "#be90ff", "#ffbd54"][
          row.gun?.Rarity ?? 0
        ],
      );
      entry.append(
        el("small", row.ID),
        el("b", row.NAME_RU || row.NAME_EN || "Без названия"),
        el("span", row.gun ? row.gun.Level : ""),
      );
      entry.onclick = () => choose(row);
      entry.onkeydown = (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const next =
            e.key === "ArrowDown"
              ? entry.nextElementSibling
              : entry.previousElementSibling;
          if (next) {
            next.focus();
            next.click();
          }
        }
      };
      fragment.append(entry);
    }
    list.append(fragment);
    count += 60;
  }
  list.onscroll = () => {
    if (
      count < shown.length &&
      list.scrollHeight - list.clientHeight - list.scrollTop < 200
    )
      more();
  };
  function filter() {
    const q = lower(search.value.trim());
    family.disabled =
      groupMenu.value !== "Оружие" || (weaponOnly && familySlot !== null);
    if (linked) family.hidden = true;
    const sorter = [
      (a, b) => (a.gun?.Level ?? 0) - (b.gun?.Level ?? 0),
      (a, b) => (b.gun?.Rarity ?? 0) - (a.gun?.Rarity ?? 0),
      (a, b) => a.NAME_RU.localeCompare(b.NAME_RU, "ru"),
      (a, b) => a.ID - b.ID,
    ][$("sort").selectedIndex];
    shown = rows
      .filter(
        (i) =>
          (!profile?.meta || !!hardware.get(i.ID)) &&
          (!linked ||
            (hardware.get(i.ID)?.socket === socket &&
              fitsCharge(hardware.get(i.ID), kit))) &&
          (!weaponOnly ||
            (i.g === "Оружие" &&
              (familySlot === null
                ? ![4, 9].includes(weaponSlot(i.gun))
                : weaponSlot(i.gun) === familySlot))) &&
          (!groupMenu.selectedIndex || i.g === groupMenu.value) &&
          (family.disabled ||
            !family.value ||
            weaponSlot(i.gun) === +family.value) &&
          (!q || i.key.includes(q)),
      )
      .sort(sorter);
    count = 0;
    list.replaceChildren();
    list.scrollTop = 0;
    $("found").textContent =
      linked || weaponOnly
        ? "Доступно · " + shown.length
        : shown.length + " из " + rows.length;
    if (!shown.length) {
      detail.replaceChildren(
        el("p", "Совпадений нет. Измените запрос или категорию."),
      );
      return;
    }
    const index = Math.max(
      0,
      shown.findIndex((row) => row.ID === active),
    );
    if (index > 59) while (count <= index) more();
    else more();
    choose(shown[index]);
    $("entry" + active)?.scrollIntoView({ block: "nearest" });
  }
  for (const ctrl of [groupMenu, family, $("sort"), search])
    ctrl.oninput = filter;
  filter();
  search.focus();
}

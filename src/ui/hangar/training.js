import { heroRank } from "../../game/progression/meta.js";
import { $, button } from "../components/dom.js";
import {
  schools,
  points as classPoints,
  learn,
  classLevel,
} from "../../game/characters/schools.js";
import { info } from "../../data/data.js";
import {
  spec,
  available,
  train,
  perks,
  mobility,
  branches,
} from "../../game/progression/career.js";
import { icon } from "../components/icons.js";
import { FREE, roleInfo } from "../../game/characters/classes.js";

export function training({
  p,
  panel,
  pop,
  persist,
  refresh,
  close,
  switchTab,
  toast,
}) {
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
      (p.meta ? " · Ур. " + heroRank(p).level : "") +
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
  skills();
}

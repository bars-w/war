import { $, fmt, cost, meter, outcome, button } from "../components/dom.js";
import { difficulties } from "../../game/modes/rounds.js";
import { tierOf, objectiveXP } from "../../game/progression/experience.js";
import { getLevel } from "../../data/levels.js";
import { info } from "../../data/data.js";
import {
  claim,
  contracts,
  contractProgress,
} from "../../game/progression/career.js";
import { icon } from "../components/icons.js";
import { DOMINATION, rules } from "../../game/modes/domination.js";
import { roleInfo } from "../../game/characters/classes.js";

export function reports({
  p,
  panel,
  pop,
  persist,
  refresh,
  close,
  switchTab,
  toast,
  portrait,
  play,
}) {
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
    const progress = contracts.map((_, i) => contractProgress(p, i));
    const closest = progress
      .filter((q) => !q.done && !q.ready && q.current > 0)
      .sort((a, b) => b.current / b.target - a.current / a.target)[0];
    contracts.forEach(([name, desc, , , , again, symbol], i) => {
      const { current, target, reward, done, ready } = progress[i];
      const line = document.createElement("div");
      line.className =
        "mission" +
        (ready
          ? " ready"
          : done
            ? " completed"
            : progress[i] === closest
              ? " nearest"
              : "");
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
        (r.levelId ? getLevel(r.levelId).name : "Архивная арена") +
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
            (r.meta
              ? "　 /　 Новый уровень аккаунта "
              : "　 /　 Очки навыков +") +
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
    if (r.meta) {
      panel.insertAdjacentHTML(
        "beforeend",
        r.meta.eligible
          ? '<div class="meta-report"><div><b>+' +
              r.meta.seasonXP +
              "</b><small>XP сезона</small></div><div><b>+" +
              fmt(r.meta.activeSeconds / 60) +
              "</b><small>Активных минут добычи</small></div><div><b>+" +
              r.meta.masteryXP +
              "</b><small>XP мастерства</small></div></div>"
          : '<p class="guide">Нет награды: дуэль, недостаточно активного времени или боевого вклада.</p>',
      );
    }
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
  return { jobs, report };
}

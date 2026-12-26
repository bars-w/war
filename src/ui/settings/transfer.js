import { $, fmt, button } from "../components/dom.js";
import { restore, rank } from "../../game/progression/career.js";

export function bindTransfer({
  platform,
  toast,
  panel,
  pop,
  close,
  profile,
  replace,
}) {
  $("full").onclick = async () => {
    try {
      await platform.fullscreen.toggle();
    } catch {
      toast("Полноэкранный режим недоступен");
    }
  };
  platform.fullscreen.onChange((active) => {
    $("full").textContent = active ? "В окно" : "На весь экран";
  });
  $("save").onclick = () => {
    const file = new Blob([JSON.stringify(profile(), null, 2)], {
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
            replace(next);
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
}

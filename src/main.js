import { loadStudio } from "./studio/assets.js";
import { createMatch } from "./match.js";
import { controls } from "./input.js";
import { drawHUD } from "./hud.js";
import { createView } from "./view.js";
import { enable, snd, toggleMute, outdoors } from "./audio.js";
import { hangar } from "./menu.js";
const hud = document.getElementById("hud"),
  g = hud.getContext("2d");
function resizeHUD() {
  const width = Math.max(
    1280,
    Math.min(
      2560,
      Math.round((hud.clientWidth * (devicePixelRatio || 1)) / 16) * 16,
    ),
  );
  hud.width = width;
  hud.height = (width * 9) / 16;
}
resizeHUD();
window.addEventListener("resize", resizeHUD);
let match = createMatch(),
  mode = "menu",
  mute = false,
  time = 0,
  acc = 0;
const dt = 1 / 180;
function audio() {
  mute = toggleMute();
  ui.setMute(mute);
}
function resume() {
  mode = "match";
  enable();
  outdoors(match.state.level.id);
  input.clear();
  ui.hide();
}
function play(kind) {
  if (!render || document.getElementById("go").disabled) return;
  match = createMatch(
    ui.hero,
    snd,
    ui.kit,
    ui.bonus,
    ui.gameType,
    ui.levelId,
    ui.history,
    kind === "trial" ? { best: ui.trialBest } : null,
  );
  acc = 0;
  resume();
}
function leave() {
  outdoors(null);
  mode = "menu";
  input.clear();
  ui.lobby();
}
function toggle(key) {
  if (mode === "match" && key === "KeyT" && match.state.trial) {
    play("trial");
    return;
  }
  if (mode === "menu") {
    ui.key(key);
  } else if (mode === "match" && ["Escape", "blur"].includes(key)) {
    mode = "pause";
    outdoors(null);
    input.clear();
    ui.pause(match.state.trial);
  } else if (mode === "pause" && ["Enter", "Escape"].includes(key)) resume();
}
const input = controls(
  hud,
  toggle,
  audio,
  () => mode === "match",
  () => match.state,
);
const ui = hangar({ play, leave, resume, audio });
let render;
async function boot() {
  const panel = document.getElementById("preparing"),
    go = document.getElementById("go");
  go.disabled = true;
  try {
    await loadStudio();
  } catch (error) {
    console.error(error);
    panel.querySelector("span").textContent =
      "Не удалось загрузить модели. Откройте игру в актуальной версии Chrome, Edge или Firefox.";
    panel.querySelector("progress").remove();
    return;
  }
  try {
    render = createView(document.getElementById("world"));
    go.disabled = false;
    requestAnimationFrame(guardFrame);
  } catch (err) {
    document.getElementById("tip").textContent =
      "Для игры нужен WebGL 2. Проверьте аппаратное ускорение браузера.";
    console.error(err);
  }
  panel.remove();
}
let lost = false;
const canvas = document.getElementById("world");
canvas.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  lost = true;
  leave();
  document.getElementById("go").disabled = true;
  document.getElementById("tip").textContent =
    "Графический контекст потерян. Ожидание восстановления…";
});
canvas.addEventListener("webglcontextrestored", () => {
  lost = false;
  document.getElementById("go").disabled = false;
  leave();
});
let last = performance.now();
function frame(now) {
  const elapsed = Math.max(0, Math.min(0.12, (now - last) / 1000));
  last = now;
  if (!lost && render && mode !== "pause") {
    time += elapsed;
    if (mode === "match") {
      acc += elapsed;
      while (acc >= dt) {
        match.step(dt, input.consume());
        acc -= dt;
      }
      if (match.state.mode === 3) {
        mode = "menu";
        outdoors(null);
        input.clear();
        ui.finish(match.state);
      }
    }
    const state = match.state;
    if (mode === "match") {
      render(state, time, null);
      drawHUD(g, state, input.aim, mute);
    } else {
      render(state, time, ui.hero, ui.options);
      g.clearRect(0, 0, hud.width, hud.height);
    }
  }
  requestAnimationFrame(guardFrame);
}
function guardFrame(now) {
  try {
    frame(now);
  } catch (e) {
    console.error(e);
    leave();
    document.getElementById("tip").textContent =
      "Ошибка графики. Сохраните профиль в настройках и перезагрузите страницу.";
    document.getElementById("go").disabled = true;
  }
}
boot();

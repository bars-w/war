import platform from "@platform";
import { resources } from "../resources/assets.js";
import { hangarAssets, matchAssets } from "../resources/groups.js";
import { url } from "../resources/images.js";
import * as loading from "./loading.js";
import { controls } from "../input/input.js";

import { createView } from "../render/engine/view.js";
import {
  enable,
  snd,
  toggleMute,
  audioScene,
  movement,
} from "../audio/audio.js";
import { hangar } from "../ui/hangar/menu.js";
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
let match,
  drawHUD,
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
  audioScene("match");
  input.clear();
  ui.hide();
}
let request = 0;
async function play(kind) {
  if (!render || lost || mode === "loading" || go.disabled) return;
  enable();
  const token = ++request;
  mode = "loading";
  loading.show("Подготовка боя");
  go.disabled = true;
  try {
    const combat = await import("./combat.js");
    if (token !== request) return;
    const next = combat.createMatch(
      ui.hero,
      snd,
      ui.kit,
      ui.bonus,
      ui.gameType,
      ui.levelId,
      ui.history,
      kind === "trial" ? { best: ui.trialBest } : null,
    );
    const ids = matchAssets(next.state);
    await resources.loadGroup("match", ids, loading.update);
    if (token !== request) return;
    render.prepare(combat);
    match = next;
    drawHUD = combat.drawHUD;
    acc = 0;
    last = performance.now();
    go.disabled = false;
    loading.hide();
    resume();
    if (document.hidden) toggle("blur");
  } catch (error) {
    if (token === request)
      loading.failure(
        error,
        () => {
          mode = "menu";
          go.disabled = false;
          play(kind);
        },
        leave,
      );
  }
}

function leave() {
  ++request;
  loading.hide();
  go.disabled = lost;
  audioScene("lobby");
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
    audioScene("pause");
    input.clear();
    ui.pause(match.state.trial);
  } else if (mode === "pause" && ["Enter", "Escape"].includes(key)) resume();
}
const input = controls(
  hud,
  toggle,
  audio,
  () => mode === "match",
  () => match?.state,
);
const go = document.getElementById("go");
let ui,
  render,
  previewReady = false,
  previewKey = "";
async function onPreview() {
  if (!ui || lost || mode !== "menu") return;
  const ids = hangarAssets(
    ui.hero,
    ui.options,
    !!document.querySelector("#poses button:nth-child(6).on"),
  );
  const key = ids.join("|");
  if (key === previewKey && previewReady) return;
  const token = ++request;
  previewReady = false;
  go.disabled = true;
  document.body.dataset.loading = "preview";
  if (!render) loading.show("Подготовка ангара");

  try {
    await resources.loadGroup("preview", ids, loading.update);
    if (token !== request) return;
    if (!render) {
      try {
        render = createView(canvas);
      } catch (error) {
        console.error(error);
        loading.hide();
        document.getElementById("tip").textContent =
          "Для игры нужен WebGL 2. Проверьте аппаратное ускорение браузера.";
        return;
      }
      requestAnimationFrame(guardFrame);
      platform.ready();
    }
    previewKey = key;
    go.disabled = false;
    previewReady = true;
    delete document.body.dataset.loading;
    loading.hide();
  } catch (error) {
    if (token === request) loading.failure(error, onPreview);
  }
}
async function boot() {
  go.disabled = true;
  try {
    await platform.init();
    for (const [family, file] of [
      ["tech", "CondBold"],
      ["heavy", "ExtraBoldItalic"],
    ]) {
      const font = new FontFace(
        family,
        "url(" + url("fonts/OpenSans-" + file) + ")",
      );
      document.fonts.add(font);
    }
    ui = hangar({ play, leave, resume, audio, platform, onPreview });
    document.getElementById("poses").addEventListener("click", onPreview);
    platform.lifecycle.onPause(() => toggle("blur"));
  } catch (error) {
    loading.failure(error, () => location.reload());
  }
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
  if (
    !lost &&
    render &&
    (mode === "match" || (mode === "menu" && previewReady))
  ) {
    time += elapsed;
    if (mode === "match") {
      acc += elapsed;
      while (acc >= dt) {
        match.step(dt, input.consume());
        acc -= dt;
      }
      if (match.state.mode === 3) {
        mode = "menu";
        audioScene("lobby");
        input.clear();
        const { score, trial } = match.state;
        if (!trial) {
          const rival = Math.max(...score.slice(1));
          snd(
            score[0] > rival
              ? "victory"
              : score[0] < rival
                ? "defeat"
                : "check",
          );
        }
        ui.finish(match.state);
      }
    }
    const state = match?.state ?? {};
    if (mode === "match") {
      const stride = render(state, time, null);
      movement(state.p, stride);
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

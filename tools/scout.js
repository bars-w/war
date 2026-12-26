import { loadStudio } from "../src/studio/assets.js";
// Map cards come from the same world pass used for gameplay.
import { DefaultLoadingManager } from "three";
window.ready = Promise.all([
  loadStudio(),
  new Promise((done) => {
    DefaultLoadingManager.onLoad = () => done(true);
  }),
]);
import { createMatch } from "../src/match.js";
import { createView } from "../src/view.js";
import { freshProfile, spec } from "../src/career.js";
import { levels } from "../src/levels.js";
import { drawHUD } from "../src/hud.js";
const canvas = document.getElementById("world");
export const render = createView(canvas);
const ctx = document.querySelector("#hud").getContext("2d");
const p = freshProfile();
p.callsign = "Вега";
const views = {
  tide: [1900, 274, 1.45],
  garden: [681, 259, 1.04],
  orbit: [674, 182, 1.02],
  polar: [629, 208, 1.03],
  city: [744, 237, 1.13],
  dock: [671, 275, 1.1],
  mill: [610, 307, 1.11],
  span: [668, 286, 1.17],
  reactor: [626, 226, 1.05],
};
window.levels = levels.map((l) => l.id);
window.scout = (id, play = 0, framing) => {
  const game = createMatch(0, undefined, p.kit, spec(p), "domination", id);
  const aim = { mx: 924, my: 312, zoom: 1.55 };
  if (play) {
    for (let i = 0; i < play; i++) {
      const a = game.state.p;
      const jump =
        id === "garden"
          ? i === 165 || i === 432
          : id === "orbit"
            ? i === 193 || i === 572
            : id === "city"
              ? i === 166 || i === 448
              : i === 185 || i === 453 || i === 662;
      game.step(1 / 180, {
        ...aim,
        K: { KeyD: a.x < 1196, KeyG: i > 380, KeyF: i === 724 },
        jump,
        fire: i > 559,
      });
    }
  }
  const state = game.state;
  if (!play) {
    state.P.forEach((a) => (a.x = -300));
    state.control = null;
    [state.X, state.Y, state.zoom] = framing?.slice(0, 3) ?? views[id];
  }
  render(state, framing?.[3] ?? 4 + play / 180, null);
  if (play) drawHUD(ctx, state, aim, false);
  else ctx.clearRect(0, 0, 1280, 720);
  return canvas.toDataURL("image/jpeg", 0.92);
};

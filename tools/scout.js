import { loadStudio } from "../src/resources/assets.js";
// Map cards come from the same world pass used for gameplay.
import * as combat from "../src/app/combat.js";
window.ready = loadStudio();
import { createMatch } from "../src/game/match/match.js";
import { createView } from "../src/render/engine/view.js";
import { freshProfile, spec } from "../src/game/progression/career.js";
import { levels } from "../src/data/levels.js";
import { drawHUD } from "../src/ui/hud/hud.js";
const canvas = document.getElementById("world");
export const render = createView(canvas);
render.prepare(combat);
const ctx = document.querySelector("#hud").getContext("2d");
const p = freshProfile();
p.callsign = "Вега";
const views = { ridge: [1290, 47, 0.99] };
window.levels = levels.map((l) => l.id);
window.scout = (id, play = 0, framing) => {
  const game = createMatch(0, undefined, p.kit, spec(p), "domination", id);
  const aim = { mx: 924, my: 312, zoom: 1.55 };
  if (play) {
    for (let i = 0; i < play; i++) {
      const a = game.state.p;
      const jump = i === 185 || i === 453 || i === 662;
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

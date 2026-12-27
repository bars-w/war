// Drive one player through a live match with ordinary input commands.
// The WebGL canvas and the matching HUD are sampled at a fixed simulation step.
import "./scout.js";
import { navigate } from "../src/game/ai/routes.js";
import { createMatch } from "../src/game/match/match.js";
import { freshProfile, spec } from "../src/game/progression/career.js";
import { drawHUD } from "../src/ui/hud/hud.js";
import { render } from "./scout.js";
const canvas = document.getElementById("world");
const ctx = document.querySelector("#hud").getContext("2d");
const demo = document.createElement("canvas");
const out = demo.getContext("2d");
const p = freshProfile();
p.callsign = "Вега";
const game = createMatch(0, undefined, p.kit, spec(p), "domination", "ridge");
let tick = 0;
window.record = (step, width = 960, show = false) => {
  const aim = { mx: 902, my: 324, zoom: 1.83 };
  for (; tick < step; tick++) {
    const s = game.state,
      a = s.p,
      cmd = navigate(a, s.control.points[2], {});
    const near = s.P.filter((e) => e.r && !e.dead).sort(
      (a1, b1) => Math.abs(a1.x - a.x) - Math.abs(b1.x - a.x),
    )[0];
    const visible = near && Math.abs(near.x - a.x) < 318;
    if (visible) {
      aim.mx = (near.x - s.X) * s.zoom;
      aim.my = (near.y - 33 - s.Y) * s.zoom;
    }
    game.step(1 / 180, {
      ...aim,
      K: { KeyD: cmd.dir === 1, KeyA: cmd.dir === -1, KeyS: cmd.down },
      jump: cmd.press,
      fire: visible,
      shield: visible && tick % 135 === 0,
    });
  }
  const state = game.state;
  render(state, tick / 180 + 8.7, null);
  demo.width = width;
  demo.height = (width * 9) / 16;
  out.drawImage(canvas, 0, 0, width, (width * 9) / 16);
  if (show) {
    drawHUD(ctx, state, aim, false);
    out.drawImage(ctx.canvas, 0, 0, width, (width * 9) / 16);
  }
  return [
    demo.toDataURL("image/jpeg", 0.94),
    Math.floor(state.p.x),
    Math.floor(state.p.y),
    !!state.p.dead,
  ];
};

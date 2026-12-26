import { strideRate } from "../../game/characters/motion.js";
import { pos, rot, setRot, solve, smooth } from "./motion.mjs";

// Distance per full cycle in arena units, calibrated against the two mid-stance
// toe positions in the Studio clips. The match phase also drives the droids,
// so each human rig keeps its own continuous playback clock.
const cycles = {
  CH_RUN_F: [79, 79, 73, 76],
  CH_RUN_B: [59, 59, 73, 76],
  CH_CROUCH_MOVE: [26, 26, 36, 38],
};

export function footwork() {
  let phase = 0,
    cycle = 0;
  return (a, clip, reset) => {
    const length = cycles[clip]?.[a.h];
    const delta = reset || phase > a.phase ? 0 : a.phase - phase;
    phase = a.phase;
    if (!length) return null;
    const distance = delta / (strideRate * (1 + 1.85 * a.crouch));
    const reverse = clip === "CH_CROUCH_MOVE" && a.u * a.face < 0;
    cycle = (cycle + (reverse ? -distance : distance) / length) % 1;
    return {
      fraction: cycle < 0 ? cycle + 1 : cycle,
      length: clip === "CH_RUN_B" ? -length : length,
    };
  };
}

// During support, counter the ground velocity with the planted toe. Use the
// asset's own ankle trajectory during swing and blend at heel strike/toe off.
// This runs in model space before the separate slope and upper-body solvers.
export function plant(n, step, unit, centers) {
  const left = step.fraction >= 0.5;
  const t = step.fraction % 0.5;
  const weight = smooth(0, 0.1, t) * (1 - smooth(0.4, 0.5, t));
  if (!weight) return;
  const s = left ? "L" : "R";
  const thigh = n["Thigh" + s],
    shin = n["Shin" + s],
    foot = n["Foot" + s];
  const toe = pos(n["Toe" + s]);
  const target = pos(foot);
  const center = centers[+left];
  target.z += (center.z + ((0.25 - t) * step.length) / unit - toe.z) * weight;
  target.y += (center.y - toe.y) * weight;
  const pole = pos(shin).sub(pos(thigh));
  pole.z += 0.13;
  const orientation = rot(foot);
  solve(thigh, shin, foot, target, pole);
  setRot(foot, orientation);
}

// Sample in the same local frame as the solver, before attaching the actor.
export function contacts(body, clips) {
  const result = {};
  for (const name of Object.keys(cycles)) {
    const d = clips.get(name).duration;
    result[name] = ["ToeR", "ToeL"].map((bone, i) => {
      body.sample(name, d * (0.25 + 0.5 * i));
      return pos(body.nodes[bone]);
    });
  }
  body.sample("CH_IDLE", 0);
  return result;
}

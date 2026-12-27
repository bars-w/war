import { Quaternion } from 'three';
import { bladeMotion, landing } from '../motion';
import { smooth, sat, pos, rot, setRot, vec, solve } from './motion';
import type { ClipSampler, RigNodes, StudioActor } from './types';

const { sin, abs, exp, max, min } = Math;
const clamp = (x: number): number => max(-1, min(1, x));

// A critically damped follower, evaluated analytically even on a slow frame.
// A null step teleports it to the target after a respawn or a camera cut.
function follower(rate: number): (target: number, dt: number | null) => number {
  let x = 0,
    velocity = 0;
  return (target, dt) => {
    if (dt === null) {
      x = target;
      velocity = 0;
      return x;
    }
    const error = x - target,
      momentum = velocity + rate * error,
      decay = exp(-rate * dt);
    x = target + (error + momentum * dt) * decay;
    velocity = (velocity - rate * momentum * dt) * decay;
    return x;
  };
}

export function response(n: RigNodes) {
  const follow = follower(21),
    lean = follower(18),
    kick = follower(42);
  const thrust = follower(17),
    surge = follower(24);
  const trail = [follower(18), follower(15), follower(14), follower(12)];
  const hair = [n.HairHigh, n.HairMid, n.HairLow, n.HairTip];
  const hems = (['L', 'R'] as const).map(
    (s) => [n[`HemEnd${s}`], n[`HemLower${s}`], n[`Tail${s}`], n[`TailMid${s}`], n[`Ribbon${s}`]] as const,
  );
  return (a: StudioActor, time: number, dt: number | null, pitch: number): void => {
    const special = a.dead || a.wall || (a.flip ?? 0) > 0 || (a.stun ?? 0) > 0;
    const stride = clamp((a.u * a.face) / 330);
    const acceleration = clamp(((a.u - (a.pitchVelocity ?? a.u)) * a.face) / 220);
    const compression = landing(a);
    const aim = follow(special ? 0 : clamp(pitch / 1.2), dt);
    const drive = lean(acceleration, dt);
    const shot = kick(sat(a.recoil / 7), dt);
    const lift = thrust(a.jet && !a.ground ? 1 : 0, dt);
    const dash = surge((a.dash ?? 0) > 0 ? 1 : 0, dt);
    const impact = sat(a.hit / 0.13);
    const rhythm = time * 3.1 + a.i * 2.7;
    const breath = sin(rhythm);
    const draft =
      stride * 0.42 +
      drive * 0.49 +
      compression * 0.48 +
      0.11 * breath +
      sat(a.v / 710) * 0.37 +
      ((a.dash ?? 0) > 0 ? 0.7 : 0);
    const relaxed = a.relaxed ?? 0;
    let wave = draft;
    for (const [i, trailStep] of trail.entries()) {
      wave = trailStep(wave, dt);
      const strand = hair[i];
      if (!special && strand) {
        strand.rotateX(wave * (i === 0 ? 0.19 : 0.085));
        strand.rotateZ(0.029 * sin(rhythm - i * 0.71) + 0.042 * (wave - draft));
      }
    }
    if (special) {
      if (a.h === 1 && a.wall && !a.dead) {
        n.Spine.rotateX(0.13);
        n.Head.rotateX(-0.09);
      }
      return;
    }
    const calm = a.ground && !a.land && !a.slash ? 1 - sat(abs(a.u) / 145) : 0;
    const stance = ([-0.06, 0.038, 0.15, 0.08][a.h] ?? 0) * calm;
    n.Spine.rotateX(stance);
    n.Head.rotateX(-stance * 0.78);
    n.Chest.rotateY(([-0.07, 0.08, -0.14, 0.13][a.h] ?? 0) * calm);
    if (a.h === 0) {
      // Wing and Hem are the side and back panels of the coat.
      for (const [sign, s] of [
        [-1, 'R'],
        [1, 'L'],
      ] as const) {
        n[`Hem${s}`].rotateZ(sign * (0.034 + lift * 0.055));
        n[`Wing${s}`].rotateX(0.046 * (1 - lift));
      }
    } else if (a.h === 1) {
      n.HairHigh.rotateX(-0.15 * calm);
      n.HairLow.rotateX(-0.18 * calm);
    } else if (a.h === 2) {
      n.Spine.rotateX(0.18 * dash);
      n.HairRoot.rotateX(0.16 * dash - 0.1 * drive);
      if (!(a.dash ?? 0)) n.Chest.rotateX(-0.26 * dash);
    } else {
      n.Chest.rotateX(-0.12 * lift);
      n.Spine.rotateX(0.16 * compression);
    }
    // The spine absorbs the first impulse. Head tracking continues through a stride.
    if (a.slash > 0) {
      const { wind, cut, lunge } = bladeMotion(a.slash);
      const turn = 0.32 * wind - 0.48 * cut;
      n.Spine.rotateY(turn * 0.62);
      n.Chest.rotateY(turn * 0.38);
      n.Spine.rotateX(-0.11 * wind + 0.16 * lunge);
      n.Head.rotateY(-0.74 * turn);
    }
    const recoil = shot * (a.gun === 4 ? 0.068 : a.gun === 1 || a.gun === 2 ? 0.2 : 0.128) + impact * 0.12;
    n.Spine.rotateX(0.105 * drive - 0.44 * recoil + 0.012 * breath);
    n.Chest.rotateX(-0.56 * recoil - 0.115 * aim + 0.012 * sin(rhythm - 0.5));
    n.Chest.rotateY(0.075 * shot - 0.09 * impact);
    n.Head.rotateX(-0.44 * aim + 0.45 * recoil - 0.06 * drive - 0.022 * breath);
    n.Head.rotateZ(0.088 * impact);
    if (relaxed > 0.001) {
      // Glance to the side, then let the shoulders follow and settle.
      const t = (time + a.h * 1.1) % 8;
      const glance = (smooth(2.24, 2.98, t) - smooth(3.88, 4.93, t)) * relaxed;
      const turn = (smooth(2.45, 3.34, t) - smooth(4.12, 5.26, t)) * relaxed;
      const direction = a.h % 2 ? -1 : 1;
      n.Chest.rotateY(direction * 0.09 * turn);
      n.Spine.rotateZ(direction * 0.035 * turn);
      n.Head.rotateY((-0.21 + 0.05 * sin(time * 0.89)) * relaxed + direction * (0.32 * glance - 0.1 * turn));
      n.Head.rotateX(0.065 * glance);
      n.Head.rotateZ(0.025 * sin(time * 1.52) * relaxed - direction * 0.046 * glance);
    }
    for (const [j, [edge, lower, tail, tip, ribbon]] of hems.entries()) {
      const flutter = 0.055 * sin(time * 6.2 + j * 2.4 + a.i) + 0.032 * sin(time * 10.4 + j);
      edge.rotateX(0.17 * draft + flutter);
      lower?.rotateX(0.14 * wave - flutter);
      tail?.rotateX(0.21 * draft + flutter);
      tip?.rotateX(0.19 * wave - flutter);
      ribbon?.rotateZ((j ? 1 : -1) * (0.11 * wave + flutter));
    }
  };
}

// Work in the actor's metre frame (+Z forward). Preserve authored foot lift
// and toe roll while bending the supporting knee on sloped walkways.
export function incline(n: RigNodes, slope: number): void {
  if (!slope) return;
  const grade = Math.atan(slope);
  const cosine = Math.cos(grade);
  const align = new Quaternion().setFromAxisAngle(vec(1, 0, 0), -grade * 0.72);
  // Sink the hips just enough to reach the lower tread at rest.
  const sink = 0.067 * abs(grade);
  n.Hips.position.y -= sink;
  for (const s of ['L', 'R'] as const) {
    const thigh = n[`Thigh${s}`],
      shin = n[`Shin${s}`],
      foot = n[`Foot${s}`];
    const hip = pos(thigh),
      ankle = pos(foot);
    const target = ankle.clone();
    target.z *= cosine;
    // Shorten the downhill stride along the incline, never by stretching
    // either leg or by raising the ankle off the tread. Intersect the line
    // y = resting height + z * slope with the sphere of available reach.
    const length = shin.position.length() + foot.position.length() - 0.001;
    const rest = ankle.y + sink + 0.011 * abs(grade);
    const dy = rest - hip.y,
      dx = ankle.x - hip.x;
    const a = 1 + slope ** 2,
      b = dy * slope - hip.z,
      c = dx ** 2 + dy ** 2 + hip.z ** 2 - length ** 2;
    const radius = Math.sqrt(max(0, b * b - a * c));
    target.z = max((-b - radius) / a, min(target.z, (-b + radius) / a));
    target.y = rest + target.z * slope;
    const pole = pos(shin).sub(hip);
    pole.z += 0.13;
    const orientation = rot(foot).premultiply(align);
    solve(thigh, shin, foot, target, pole);
    setRot(foot, orientation);
  }
  n.Spine.rotateX(0.14 * grade);
}

export function expression(body: ClipSampler, a: StudioActor, time: number, age: number): void {
  const blink = (time + 0.74 + a.i * 0.39) % ([3.47, 3.04, 2.71, 3.92][a.h] ?? 3.47);
  if (a.hit > 0) body.overlay('Face_Pain', 0.39 - a.hit);
  else if (blink < 0.19) body.overlay('Face_Blink', blink);
  else if ((a.dash ?? 0) > 0 || (a.flip ?? 0) > 0 || a.jet || a.land > 0)
    body.overlay('Face_Effort', min(0.42, age + 0.13));
  else if (a.aimDemo || a.recoil > 0 || a.reload > 0) body.overlay('Face_Focus', min(0.84, age + 0.35));
  else if ((a.relaxed ?? 0) > 0.5)
    body.overlay(a.h === 1 || a.h === 3 ? 'Face_Focus' : 'Face_Smile', min(1.7, (time + a.h * 1.1) % 8));
  else body.overlay('Face_Blink', 0.19);
}

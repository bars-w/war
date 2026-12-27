import * as T from 'three';
import type { CatalogEntry } from '../../catalog/catalog.types';
import { quat as q, cm, vec, solve, rot, pos, setRot, PI, cos } from './motion';
import type { MotionVecArgs } from './motion';
import { isMesh } from './types';
import type { ClipSampler, FitPose, RigNodes, SampledAsset } from './types';

interface InterpolatingTrack extends T.KeyframeTrack {
  createInterpolant(): T.Interpolant;
}
function isInterpolatingTrack(track: T.KeyframeTrack): track is InterpolatingTrack {
  return 'createInterpolant' in track && typeof track.createInterpolant === 'function';
}
type SampledChannel = T.Vector3 | T.Quaternion | number[];
function channelOf(node: T.Object3D, field: string): SampledChannel | undefined {
  switch (field) {
    case 'position':
    case 'scale':
      return node[field];
    case 'quaternion':
      return node.quaternion;
    case 'morphTargetInfluences':
      return isMesh(node) ? node.morphTargetInfluences : undefined;
    default:
      return undefined;
  }
}

// A deterministic clip sampler. Reset the channels touched by IK before scrubbing.
export function sampler(asset: SampledAsset): ClipSampler {
  const nodes: Record<string, T.Object3D> = {};
  const rest: [T.Object3D, T.Vector3, T.Quaternion, T.Vector3][] = [];
  const channels = new Map<string, (t: number) => void>();
  asset.scene.traverse((o) => {
    nodes[o.name] = o;
    // Reset animated jet meshes too. Run and hit clips omit the thruster tracks.
    if (!isMesh(o) || /^(GyroFX|JetFX)/.test(o.name))
      rest.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
  });
  for (const clip of asset.animations) {
    const list = clip.tracks.map((tr) => {
      const [key, field] = tr.name.split('.');
      if (key === undefined || field === undefined) throw new Error('Invalid track name: ' + tr.name);
      const node = nodes[key];
      if (!node) throw new Error('Missing animated node: ' + key);
      const dest = channelOf(node, field);
      if (!dest) throw new Error('Unsupported animation track: ' + tr.name);
      if (!isInterpolatingTrack(tr)) throw new Error('Track has no interpolant: ' + tr.name);
      const it = tr.createInterpolant();
      return (t: number): void => {
        const a = it.evaluate(t);
        if (Array.isArray(dest)) dest.splice(0, a.length, ...a);
        else dest.fromArray(a);
      };
    });
    channels.set(clip.name, (t) => {
      for (const fn of list) fn(t);
    });
  }
  function sample(name: string, time: number): void {
    for (const [o, p, r, s] of rest) {
      o.position.copy(p);
      o.quaternion.copy(r);
      o.scale.copy(s);
    }
    if (name.startsWith('Face_')) channels.get('CH_IDLE')?.(0);
    channels.get(name)?.(time);
  }
  return { nodes: nodes as RigNodes, sample, overlay: (name, t) => channels.get(name)?.(t) };
}
export function displayBody(scene: T.Object3D, armed = false): void {
  scene.traverse((o) => {
    if (/^(VLR7_|Takt__)/.test(o.name)) o.visible = false;
    if (o.name === 'Razryad') o.visible = armed;
  });
}
// Studio devices point down -Y with their payload on +X. Align the shoe to
// the elbow–wrist line, then offset to the outside of each dressed forearm.
export function fitCuff(n: RigNodes, h: number, seat: T.Object3D): void {
  // Distance from elbow, sleeve radius (cm), flare towards the wrist (rad).
  const spec = (
    [
      [15, 11.6, 0.17],
      [15.8, 11.3, 0.04],
      [15.8, 11.3, 0.04],
      [19.5, 7.8, 0.08],
    ] as const
  )[h];
  if (!spec) throw new Error('Unknown wrist cuff: ' + h);
  const [along, radius, flare] = spec;
  const up = n.HandL.position.clone().normalize().negate();
  const front = vec(1, 0, 0).cross(up).normalize();
  const outer = up.clone().cross(front);
  seat.position
    .copy(outer)
    .multiplyScalar(radius / 100)
    .addScaledVector(up, -along / 100)
    .sub(n.WristModule.position);
  seat.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(outer, up, front));
  seat.rotateZ(flare);
}

function part(gear: T.Object3D, name: string): T.Object3D {
  const node = gear.getObjectByName(name);
  if (!node) throw new Error('Missing weapon part: ' + name);
  return node;
}

export function fit(n: RigNodes, gear: T.Object3D, item: CatalogEntry, pose: FitPose): void {
  const { i, type } = item;
  const { aim, pitch, yaw, recoil, load, slash, bore } = pose;
  const local = (...a: MotionVecArgs): T.Vector3 => n.Chest.localToWorld(cm(...a));
  const chest = rot(n.Chest),
    ren = n.ForearmR.position.length() > 0.265;
  const hold = (side: 'L' | 'R', target: T.Vector3, palm: T.Quaternion, closed = true): number => {
    const s = side === 'L' ? 1 : -1,
      hand = n[`Hand${side}`],
      grip = n[`Grip${side}`];
    const wrist = target.clone().sub(grip.position.clone().applyQuaternion(palm));
    solve(
      n[`UpperArm${side}`],
      n[`Forearm${side}`],
      hand,
      wrist,
      vec(s * 0.86, -1, -0.38).applyQuaternion(chest),
    );
    setRot(hand, palm);
    const fingers = ['Index', 'Middle', 'Ring', 'Little'] as const;
    fingers.forEach((finger, j) => {
      const f = `${finger}${side}` as const;
      const strength = closed ? (type === 2 ? 0.99 : type < 2 && s < 0 && j === 0 ? 0.34 : 0.78) : 0.08;
      n[f].rotation.set(0, 0.08 * s, -s * 0.29 * strength);
      n[`${f}2`].rotation.z = -s * 0.94 * strength;
      n[`${f}3`].rotation.z = -s * 0.83 * strength;
    });
    n[`Thumb${side}`].rotation.set(-0.42, 0.09 * s, 0.16 * s);
    return pos(grip).distanceTo(target);
  };
  const melee = type === 2,
    pistol = type === 1,
    big = [5, 6, 7].includes(i),
    left = gear.getObjectByName('GripL');
  // The simulation's pitch is absolute; the torso can lean during a stride.
  const swing = melee
    ? chest
        .clone()
        .multiply(q(0, -0.21 + slash.cut * 0.95, 0))
        .multiply(
          q(-((i === 16 ? 0.99 : i === 15 ? 0.68 : 0.38) + slash.wind * 0.95 - slash.cut * 1.14), 0, 0),
        )
    : q(0, yaw, 0)
        .multiply(q(-pitch, 0, 0))
        .multiply(q(0, 0, pose.roll ?? 0));
  const dir = swing.clone().multiply(q(0, -PI / 2, 0));
  gear.quaternion.copy(dir);
  const P = melee
    ? local(-6 + slash.cut * 12, -4 + slash.wind * 19, 40 + slash.lunge * 12)
    : pistol
      ? local(-11 + 6 * aim, 1 + 12 * aim, 39 + 10 * aim)
      : local(-12 + 4 * aim, (big ? -7 : -4) + 11 * aim, (ren ? 34 : 31) + (big ? 2 : 0) + aim);
  if (!melee) {
    // VLR-7 is authored around the receiver, not the trigger hand.
    P.sub(part(gear, 'GripR').position.clone().applyQuaternion(dir));
    const muzzle = part(gear, 'Muzzle').position;
    P.y = T.MathUtils.lerp(P.y, bore - muzzle.y * cos(pitch) + P.z * Math.tan(pitch), aim);
    P.y = T.MathUtils.clamp(P.y, pos(n.Chest).y - 0.31, pos(n.Chest).y + 0.34);
    P.z -= 0.006 * recoil + 0.064 * load.tuck;
    P.y += 0.043 * load.tuck;
  }
  // Determine the support hand target before solving either arm. A pistol
  // has no second grip, so only constrain it while the hand is on the magazine.
  const mag: T.Object3D | undefined =
    load.tuck > 0
      ? (gear.getObjectByName('Magazine') ??
        gear.getObjectByName('ZNT_Magazine') ??
        gear.getObjectByName('Canister') ??
        gear.getObjectByName('Drum'))
      : undefined;
  const contact = pistol && !left && mag ? Math.max(load.grasp, load.reach) : 0;
  const hands: {
    side: 'L' | 'R';
    palm: T.Quaternion;
    center: T.Vector3;
    radius: number;
    offset: T.Vector3;
  }[] = [];
  const sides: readonly ('R' | 'L')[] = left || contact ? ['R', 'L'] : ['R'];
  for (const side of sides) {
    const s = side === 'R' ? -1 : 1;
    let palm: T.Quaternion, offset: T.Vector3;
    if (side === 'L' && contact && mag) {
      palm = swing.clone().multiply(q(-PI / 2, 0.27, 1.08));
      offset = mag.localToWorld(cm(0, -3.5, 0)).sub(pos(gear));
      offset.lerp(cm(-3, 6, 2).applyQuaternion(dir), load.reach);
    } else {
      palm = melee
        ? swing.clone().multiply(q(0, 0, -s * 0.86))
        : s > 0
          ? dir
              .clone()
              .multiply(new T.Quaternion(-0.5, 0.5, -0.5, 0.5))
              .multiply(q(0, 0, -0.074))
          : swing.clone().multiply(q(-PI / 2 - 0.125, -0.057, -0.24));
      offset = part(gear, 'Grip' + side)
        .position.clone()
        .applyQuaternion(dir);
      if (side === 'L' && !melee) {
        if (mag) offset.lerp(mag.localToWorld(cm(0, -5, 0)).sub(pos(gear)), load.grasp);
        offset.lerp(cm(6, 8, 2).applyQuaternion(dir), load.reach);
      }
    }
    const center = pos(n[`UpperArm${side}`])
      .sub(offset)
      .add(n[`Grip${side}`].position.clone().applyQuaternion(palm));
    const radius =
      n[`Forearm${side}`].position.length() +
      n[`Hand${side}`].position.length() -
      0.002 +
      (side === 'L' && contact ? (1 - contact) * 0.62 : 0);
    hands.push({ side, palm, center, radius, offset });
  }
  // Project the whole rigid prop into the intersection of both reach spheres.
  for (let k = 0; k < 8; k++)
    for (const h of hands) {
      const d = h.center.distanceTo(P);
      if (d > h.radius) P.lerp(h.center, 1 - h.radius / d);
    }
  gear.position.copy(P);
  for (const h of hands) {
    const target = P.clone().add(h.offset);
    if (h.side === 'L' && contact && contact < 1) {
      // Release a free hand back into its sampled pose, including the fingers.
      const bones: T.Object3D[] = [n.UpperArmL, n.ForearmL, n.HandL, n.ThumbL];
      for (const f of ['IndexL', 'MiddleL', 'RingL', 'LittleL'] as const) {
        bones.push(n[f], n[`${f}2`], n[`${f}3`]);
      }
      const rest = bones.map((o) => o.quaternion.clone());
      hold(h.side, target, h.palm);
      bones.forEach((o, i) => {
        const original = rest[i];
        if (original !== undefined) o.quaternion.slerp(original, 1 - contact);
      });
    } else hold(h.side, target, h.palm);
  }
}

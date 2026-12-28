import { footwork, plant, contacts } from './footwork';
import { bladeTrail } from './sweep';
import { fittings, wristMount } from './apparatus';
import * as T from 'three';
import { paint, reloadScale } from '../../career/career';
import { model } from '../../arsenal/arsenal';
import { lineOfFire } from '../../battle/physics/physics';
import { bladeMotion, reloadPose } from '../motion';
import { response, incline, expression } from './response';
import { defenses } from './rig';
import { guards, muzzle, barrelKit } from './hardware';
import { joint } from '../../../render/engine/finish';
import { rail } from '../../../render/engine/acrobatics';
import { catalog } from '../../catalog/catalog.data';
import { instance } from '../../../resources/assets';
import { sampler, fit } from './fitting';
import { actionTrack, clipTime } from './animation';
import { slots, weaponItem, weaponKey } from '../cast';
import { isBone, isMesh } from './types';
import type { StudioActor, StudioOptions } from './types';
import type { ArsenalWeapon } from '../../arsenal/arsenal';
import type { CatalogEntry } from '../../catalog/catalog.types';
import type { Fighter } from '../../battle/match/model';
import type { ReloadPose } from '../motion';

const { PI, sin, cos, abs } = Math;
const { clamp, lerp } = T.MathUtils;
const techTones: Readonly<Record<string, number>> = {
  chemical: 0x59d79a,
  energy: 0x947cff,
  fire: 0xff6a23,
};

// Geometry, clips and undyed materials belong to the template cache. Local changes
// are restricted to the skeleton, prop transforms and personal outfit materials.
function tint(scene: T.Object3D, team: number, style: number | undefined): void {
  const palette: readonly (number | string)[] | undefined =
    team === 1
      ? [0xff553e, 0xff754f]
      : team === 2
        ? [0x40ff95, 0x68ffaf]
        : style === undefined
          ? undefined
          : paint(style)?.palette;
  if (!palette) return;
  const copies = new Map<T.MeshStandardMaterial, T.MeshStandardMaterial>();
  scene.traverse((o) => {
    if (!isMesh(o) || /Expression|Lips/.test(o.name)) return;
    const material = o.material;
    if (Array.isArray(material) || !(material instanceof T.MeshStandardMaterial)) return;
    const source = material;
    if (!['metal', 'jersey', 'nylon', 'trim', 'leather', 'cloth', 'lacquer'].includes(source.name)) return;
    let mat = copies.get(source);
    if (!mat) {
      mat = source.clone();
      mat.onBeforeCompile = source.onBeforeCompile.bind(mat);
      mat.customProgramCacheKey = source.customProgramCacheKey.bind(mat);
      mat.userData.personal = true;
      const accent = ['metal', 'lacquer', 'trim'].includes(source.name);
      // Retain the costume's values.
      const strength = team ? (accent ? 0.6 : 0.12) : 0.76;
      const tintColor = palette[accent ? 1 : 0];
      if (tintColor === undefined) return;
      mat.color.lerp(new T.Color(tintColor), strength).multiplyScalar(team ? 1.08 : 1.38);
      copies.set(source, mat);
    }
    o.material = mat;
  });
}

function armament(item: CatalogEntry, spec: ArsenalWeapon) {
  const asset = instance(weaponKey(item));
  const { nodes: n, sample } = sampler(asset);
  const tone = spec.fixedVariant && spec.subclass !== 'melee' ? techTones[spec.Technology] : undefined;
  if (tone) {
    const copies = new Map<T.MeshStandardMaterial, T.MeshStandardMaterial>();
    asset.scene.traverse((o) => {
      if (!isMesh(o)) return;
      const material = o.material;
      if (Array.isArray(material) || !(material instanceof T.MeshStandardMaterial)) return;
      const source = material;
      if (!['lacquer', 'trim', 'glint'].includes(source.name)) return;
      let mat = copies.get(source);
      if (!mat) {
        mat = source.clone();
        mat.color.lerp(new T.Color(tone), 0.63);
        if (mat.emissive) {
          mat.emissive.set(tone);
          mat.emissiveIntensity = 0.16;
        }
        mat.userData.personal = true;
        copies.set(source, mat);
      }
      o.material = mat;
    });
  }
  const magazine = n.Magazine || n.ZNT_Magazine || n.Canister;
  const bolt = n.Bolt || n.ZNT_Bolt || n.Slide;
  const trigger = n.Trigger || n.ZNT_Trigger;
  if (n.Muzzle) barrelKit(n.Muzzle, item, spec);
  const flash = n.Muzzle ? muzzle(n.Muzzle, item) : undefined;
  let spin = 0,
    speed = 0;
  function animate(a: StudioActor, load: ReloadPose, dt: number): void {
    sample('', 0);
    flash?.(a);
    if (magazine) {
      magazine.position.y -= load.pull * 0.16 + load.belt * 0.06;
      magazine.position.x -= load.belt * 0.06;
      magazine.rotation.z -= load.pull * 0.24;
      magazine.position.z -= load.belt * 0.045;
      magazine.rotation.x += load.belt * 0.45;
    }
    if (bolt) bolt.position.x -= 0.06 * load.bolt + 0.005 * a.recoil;
    if (trigger) trigger.rotation.z -= a.flash > 0 ? 0.25 : 0;
    const pump = n.Pump;
    if (pump) pump.position.x -= 0.08 * load.bolt;
    const rotor = n.Rotor;
    if (rotor) {
      speed = a.recoil > 0 ? 31 : speed * Math.exp(-dt * 5);
      spin = (spin + speed * dt) % (2 * PI);
      rotor.rotation.x = spin;
    }
    const drum = n.Drum;
    if (drum) drum.rotation.x = load.pull * PI * 2;
  }
  return {
    scene: asset.scene,
    item,
    animate,
    barrel: n.Muzzle,
    tip: item.type === 2 ? n.Tip : null,
  };
}

function cuff(marker: T.Object3D, id: number) {
  const entry = catalog[17 + id];
  if (!entry) throw new Error('Unknown wrist catalog entry: ' + id);
  const asset = instance(entry.id);
  const { sample } = sampler(asset);
  marker.add(asset.scene);
  let previous = 0,
    start = -1;
  const clips = asset.animations;
  const first = clips[0];
  if (!first) throw new Error('Missing wrist animation: ' + entry.id);
  const second = clips[1];
  return (a: StudioActor, time: number): void => {
    if ((a.rocket ?? 0) > previous + 0.01) start = time;
    previous = a.rocket ?? 0;
    const age = start < 0 ? Infinity : time - start;
    if (id === 3 && (a.sphere ?? 0) > 0 && age > first.duration) {
      if (!second) throw new Error('Missing secondary wrist animation: ' + entry.id);
      sample(second.name, age % second.duration);
    } else sample(first.name, age < first.duration ? age : 0);
  };
}

export function studioFighter(
  scene: T.Object3D,
  h: number,
  team: number,
  preview: boolean,
  options: StudioOptions,
) {
  const root = joint(scene),
    stage = joint(root);
  const slot = slots[h];
  if (!slot) throw new Error('Unknown hero slot: ' + h);
  const asset = instance(slot + (preview ? '_Lite' : '_Distance'));
  const body = sampler(asset);
  tint(asset.scene, team, options.bonus?.style);
  const clips = new Map<string, T.AnimationClip>(asset.animations.map((c) => [c.name, c]));
  const centers = contacts(body, clips);
  const advance = footwork();
  stage.add(asset.scene);
  const actuate = guards(body.nodes, h, team, preview);
  const accessories = fittings(body.nodes, h, preview);
  const react = response(body.nodes);
  const defend = defenses(root, team);
  const wrist = cuff(wristMount(body.nodes, h, preview, team), options.wristId ?? 0);
  const wall = preview && h === 1 ? rail(stage, 0, 0, 96, true) : null;
  if (wall) {
    wall.scale.setScalar(1 / 36);
    wall.rotation.y = -PI / 2;
    // The palm and soles meet the near face at 1.38 m.
    wall.position.set(0, 1.32, 1.58);
  }
  const weapons = new Map<number, ReturnType<typeof armament>>();
  // Save transforms at a clip boundary for a short crossfade before applying IK.
  const bones = Object.values(body.nodes)
    .filter(isBone)
    .map((o) => ({
      o,
      p: o.position.clone(),
      q: o.quaternion.clone(),
      scale: o.scale.clone(),
    }));
  const unit = h === 3 ? 34.8 : 37;
  stage.scale.setScalar(unit);
  const action = actionTrack();
  let sweep: ReturnType<typeof bladeTrail> | undefined;
  let last = -1,
    current = '',
    start = 0,
    active: ReturnType<typeof armament> | undefined,
    heading = 0,
    transition = 0;
  function pose(a: StudioActor, time: number): number | undefined {
    root.visible = !a.dead || a.dead > 1.3;
    if (!root.visible) return;
    const dt = time - last,
      reset = last < 0 || dt > 0.35 || dt < 0;
    last = time;
    root.position.set(a.x, -a.y, preview ? (a.z ?? 0) : 0);
    const showcaseName = preview && a.showcase ? a.showcase : null;
    const show = showcaseName !== null;
    const name = showcaseName ?? action(a, reset ? null : dt);
    if (reset || name !== current) {
      transition =
        reset || (!preview && (a.flip ?? 0) > 0)
          ? 0
          : preview && (show || current.endsWith('_Showcase') || name === 'CH_RUN_F')
            ? 0.21
            : (a.dash ?? 0) > 0 || name === 'AIRA_DASH_EXIT'
              ? 0.035
              : name === 'CH_JUMP_LAUNCH' || a.land > 0
                ? 0.045
                : 0.105;
      for (const { o, p, q, scale } of bones) {
        p.copy(o.position);
        q.copy(o.quaternion);
        scale.copy(o.scale);
      }
      current = name;
      start = time;
    }
    const age = time - start;
    const clip = clips.get(name);
    if (!clip) throw new Error('Missing animation clip: ' + name);
    const step = advance(a, name, reset);
    body.sample(
      name,
      show ? (a.showTime ?? 0) : step ? step.fraction * clip.duration : clipTime(clip, a, age),
    );
    // Sample all secondary motion in the same local frame as the arm solver.
    stage.matrixWorldAutoUpdate = false;
    stage.matrixWorld.identity();
    const slope = defend(a, preview, a.dead > 0);
    const pitch = Math.atan2(-sin(a.ang), abs(cos(a.ang)));
    const sight = preview ? (a.aimDemo ?? 0) : 1;
    if (!show) react(a, time, reset ? null : dt, sight * pitch);
    if (step) {
      const center = centers[name];
      if (!center) throw new Error('Missing foot contacts: ' + name);
      plant(body.nodes, step, unit, center);
    }
    incline(body.nodes, slope);
    if (age < transition) {
      const blend = 1 - T.MathUtils.smoothstep(age + Math.min(dt, transition * 0.65), 0, transition);
      for (const { o, p, q, scale } of bones) {
        o.position.lerp(p, blend);
        o.quaternion.slerp(q, blend);
        o.scale.lerp(scale, blend);
      }
    }
    if (!show) expression(body, a, time, age);

    const target = preview ? (a.rotation ?? 0) : (a.wall && !a.flash ? -1 : 1) * a.face * (PI / 2 - 0.025);
    heading = reset || preview || a.flash > 0 ? target : lerp(heading, target, 1 - Math.exp(-dt * 38));
    stage.rotation.set(0, heading, 0);
    if (wall) wall.visible = !!a.demoRail;
    if (!weapons.has(a.gun)) {
      const spec = model(options, a.gun);
      const item = weaponItem(a.gun, spec);
      if (!item) throw new Error('Missing weapon catalog entry: ' + a.gun);
      const gun = armament(item, spec);
      weapons.set(a.gun, gun);
      stage.add(gun.scene);
    }
    if (active) active.scene.visible = false;
    const activeWeapon = weapons.get(a.gun);
    if (!activeWeapon) throw new Error('Missing weapon: ' + a.gun);
    active = activeWeapon;
    const weapon = activeWeapon;
    const stowed = Boolean(show || a.dead || ((a.wall || (a.flip ?? 0) > 0) && !a.flash));
    weapon.scene.visible = !stowed;
    wrist(a, time);
    actuate(a, time);
    accessories(a, time, reset ? null : dt);
    if (stowed || !weapon.tip) sweep?.(null, time, 0, true);
    if (stowed) {
      stage.matrixWorldAutoUpdate = true;
      return;
    }
    const reload =
      a.reload > 0
        ? clamp(
            1 -
              a.reload /
                (model(a, a.gun).ReloadTime *
                  (a.reloadFactor ?? reloadScale({ main: a.main ?? -1, gun: a.gun, bonus: a.bonus }))),
            0,
            1,
          )
        : 0;
    const load = reloadPose(reload);
    weapon.animate(a, load, reset ? 0 : dt);
    body.nodes.Head.rotateX(load.tuck * 0.2);
    body.nodes.Chest.rotateY(load.tuck * 0.13);
    const aim = sight * (1 - load.tuck);
    const ready = lerp(
      -0.26,
      ([-0.32, -0.46, -0.21, -0.38][h] ?? -0.26) + 0.027 * sin(time * 1.6),
      a.relaxed ?? 0,
    );
    fit(body.nodes, weapon.scene, weapon.item, {
      aim,
      load,
      slash: bladeMotion(a.slash || 0),
      recoil: a.recoil,
      pitch:
        lerp(ready, clamp(pitch, -1.48, 1.48), aim) +
        a.recoil * (a.gun === 4 ? 0.021 : a.gun === 1 || a.gun === 2 ? 0.012 : 0.007) +
        load.tuck * 0.52 -
        (a.switchTime || 0) * 1.32,
      yaw: (1 - aim) * (0.64 - load.tuck * 0.25),
      roll: -0.29 * load.tuck + 0.12 * load.press,
      bore: lineOfFire(a as Fighter) / unit,
    });
    if (weapon.tip) {
      sweep ??= bladeTrail(stage);
      sweep(weapon, time, a.slash, reset);
    }
    stage.matrixWorldAutoUpdate = true;
    return step?.fraction;
  }
  const lampPosition = new T.Vector3();
  function muzzlePosition(): T.Vector3 | null | undefined {
    if (!root.visible || !active?.scene.visible) return null;
    return active.barrel?.getWorldPosition(lampPosition);
  }
  return { root, pose, muzzlePosition };
}

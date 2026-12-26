import { bladeTrail } from "./sweep.js";
import { fittings } from "./gear.js";
import * as T from "three";
import { catalog as dyes, reloadScale } from "../../game/progression/career.js";
import { model } from "../../game/equipment/arsenal.js";
import { lineOfFire } from "../../game/physics/physics.js";
import { bladeMotion, reloadPose } from "../../game/characters/motion.js";
import { response, incline, expression } from "./response.js";
import { defenses } from "./rig.js";
import { guards, muzzle } from "./hardware.js";
import { joint } from "../engine/finish.js";
import { rail } from "../engine/acrobatics.js";
import { catalog } from "../../data/catalog.mjs";
import { instance } from "../../resources/assets.js";
import { sampler, fit } from "./fitting.mjs";
import { actionTrack, clipTime } from "./animation.js";
import { slots, weaponItem, weaponKey } from "../../data/cast.js";

const { PI, sin, cos, abs } = Math;
const { clamp, lerp } = T.MathUtils;

// Geometry, clips and undyed materials belong to the template cache. Local changes
// are restricted to the skeleton, prop transforms and personal outfit materials.
function tint(scene, team, style) {
  const palette =
    team === 1
      ? [0xff553e, 0xff754f]
      : team === 2
        ? [0x40ff95, 0x68ffaf]
        : dyes[style]?.[5];
  if (!palette) return;
  const copies = new Map();
  scene.traverse((o) => {
    if (!o.isMesh || /Expression|Lips/.test(o.name)) return;
    const source = o.material;
    if (
      ![
        "metal",
        "jersey",
        "nylon",
        "trim",
        "leather",
        "cloth",
        "lacquer",
      ].includes(source.name)
    )
      return;
    if (!copies.has(source)) {
      const mat = source.clone();
      mat.onBeforeCompile = source.onBeforeCompile;
      mat.customProgramCacheKey = source.customProgramCacheKey;
      mat.userData.personal = true;
      const accent = ["metal", "lacquer", "trim"].includes(source.name);
      mat.color.lerp(new T.Color(palette[+accent]), 0.76).multiplyScalar(1.38);
      copies.set(source, mat);
    }
    o.material = copies.get(source);
  });
}

function armament(item) {
  const asset = instance(weaponKey(item));
  const { nodes: n, sample } = sampler(asset);
  const magazine = n.Magazine || n.ZNT_Magazine || n.Canister;
  const bolt = n.Bolt || n.ZNT_Bolt || n.Slide;
  const trigger = n.Trigger || n.ZNT_Trigger;
  const flash = n.Muzzle && muzzle(n.Muzzle, item);
  let spin = 0,
    speed = 0;
  function animate(a, load, dt) {
    sample("", 0);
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
    if (n.Pump) n.Pump.position.x -= 0.08 * load.bolt;
    if (n.Rotor) {
      speed = a.recoil > 0 ? 31 : speed * Math.exp(-dt * 5);
      spin = (spin + speed * dt) % (2 * PI);
      n.Rotor.rotation.x = spin;
    }
    if (n.Drum) n.Drum.rotation.x = load.pull * PI * 2;
  }
  return {
    scene: asset.scene,
    item,
    animate,
    tip: item.type === 2 ? n.Tip : null,
  };
}

function cuff(marker, id) {
  const asset = instance(catalog[17 + id].id);
  const { sample } = sampler(asset);
  marker.add(asset.scene);
  let previous = 0,
    start = -1;
  return (a, time) => {
    if (a.rocket > previous + 0.01) start = time;
    previous = a.rocket ?? 0;
    const age = start < 0 ? Infinity : time - start;
    const clips = asset.animations;
    if (id === 3 && a.sphere > 0 && age > clips[0].duration)
      sample(clips[1].name, age % clips[1].duration);
    else sample(clips[0].name, age < clips[0].duration ? age : 0);
  };
}

export function studioFighter(scene, h, team, preview, options) {
  const root = joint(scene),
    stage = joint(root);
  const asset = instance(slots[h] + (preview ? "_Lite" : "_Distance"));
  const body = sampler(asset);
  tint(asset.scene, team, options.bonus?.style);
  stage.add(asset.scene);
  const actuate = guards(body.nodes, h, team, preview);
  const equipment = fittings(body.nodes, h, preview);
  const react = response(body.nodes);
  const defend = defenses(root, team);
  const wrist = cuff(body.nodes.WristModule, options.wristId ?? 0);
  const wall = preview && h === 1 ? rail(stage, 0, 0, 96, true) : null;
  if (wall) {
    wall.scale.setScalar(1 / 36);
    wall.rotation.y = -PI / 2;
    wall.position.set(-0.22, 0.94, 0.7);
  }
  const clips = new Map(asset.animations.map((c) => [c.name, c]));
  const weapons = new Map();
  // Save transforms at a clip boundary for a short crossfade before applying IK.
  const bones = Object.values(body.nodes)
    .filter((o) => o.isBone)
    .map((o) => ({
      o,
      p: o.position.clone(),
      q: o.quaternion.clone(),
    }));
  const unit = h === 3 ? 34.8 : 37;
  stage.scale.setScalar(unit);
  const action = actionTrack();
  let sweep;
  let last = -1,
    current = "",
    start = 0,
    active,
    heading = 0,
    transition = 0;
  function pose(a, time) {
    root.visible = !a.dead || a.dead > 1.3;
    if (!root.visible) return;
    const dt = time - last,
      reset = last < 0 || dt > 0.35 || dt < 0;
    last = time;
    root.position.set(a.x, -a.y, 0);
    const name = action(a, reset ? null : dt);
    if (reset || name !== current) {
      transition =
        reset || a.flip > 0
          ? 0
          : a.dash > 0 || name === "AIRA_DASH_EXIT"
            ? 0.035
            : name === "CH_JUMP_LAUNCH" || a.land > 0
              ? 0.045
              : 0.105;
      for (const { o, p, q } of bones) {
        p.copy(o.position);
        q.copy(o.quaternion);
      }
      current = name;
      start = time;
    }
    const age = time - start;
    body.sample(name, clipTime(clips.get(name), a, age));
    // Sample all secondary motion in the same local frame as the arm solver.
    stage.matrixWorldAutoUpdate = false;
    stage.matrixWorld.identity();
    const slope = defend(a, preview, a.dead > 0);
    const pitch = Math.atan2(-sin(a.ang), abs(cos(a.ang)));
    react(a, time, reset ? null : dt, preview && !a.aimDemo ? 0 : pitch);
    incline(body.nodes, slope);
    if (age < transition) {
      const blend =
        1 -
        T.MathUtils.smoothstep(
          age + Math.min(dt, transition * 0.65),
          0,
          transition,
        );
      for (const { o, p, q } of bones) {
        o.position.lerp(p, blend);
        o.quaternion.slerp(q, blend);
      }
    }
    expression(body, a, time, age);
    if (wall) wall.visible = !!a.demoRail;
    const target = preview
      ? a.rotation + (a.demoRail ? -0.33 : 0.5)
      : (a.wall && !a.flash ? -1 : 1) * a.face * (PI / 2 - 0.025);
    heading =
      reset || preview || a.flash > 0
        ? target
        : lerp(heading, target, 1 - Math.exp(-dt * 38));
    stage.rotation.set(0, heading, 0);
    if (!weapons.has(a.gun)) {
      const gun = armament(weaponItem(a.gun, model(options, a.gun)));
      weapons.set(a.gun, gun);
      stage.add(gun.scene);
    }
    if (active) active.scene.visible = false;
    active = weapons.get(a.gun);
    const stowed = a.dead || ((a.wall || a.flip > 0) && !a.flash);
    active.scene.visible = !stowed;
    wrist(a, time);
    actuate(a, time);
    equipment(a, time, reset ? null : dt);
    if (stowed || !active.tip) sweep?.(null, time, 0, true);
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
                  (a.reloadFactor ?? reloadScale(a))),
            0,
            1,
          )
        : 0;
    const load = reloadPose(reload);
    active.animate(a, load, reset ? 0 : dt);
    body.nodes.Head.rotateX(load.tuck * 0.2);
    body.nodes.Chest.rotateY(load.tuck * 0.13);
    const aim = (preview && !a.aimDemo ? 0 : 1) * (1 - load.tuck);
    const ready = a.relaxed ? -0.39 + 0.027 * sin(time * 1.6) : -0.26;
    fit(body.nodes, active.scene, active.item, {
      aim,
      load,
      slash: bladeMotion(a.slash || 0),
      recoil: a.recoil,
      pitch:
        lerp(ready, clamp(pitch, -1.48, 1.48), aim) +
        a.recoil * 0.009 +
        load.tuck * 0.52 -
        (a.switchTime || 0) * 1.32,
      yaw: (1 - aim) * (0.64 - load.tuck * 0.25),
      roll: -0.29 * load.tuck + 0.12 * load.press,
      bore: lineOfFire(a) / unit,
    });
    if (active.tip) {
      sweep ??= bladeTrail(stage);
      sweep(active, time, a.slash, reset);
    }
    stage.matrixWorldAutoUpdate = true;
  }
  return { root, pose };
}

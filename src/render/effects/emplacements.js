import * as T from "three";
import { joint, halo } from "../engine/finish.js";
import { instance } from "../../resources/assets.js";
import { catalog } from "../../data/catalog.mjs";
import { sampler } from "../characters/fitting.mjs";

function construct(scene, type, team) {
  const mount = joint(scene);
  const asset = instance(catalog[22 + type].id);
  const { nodes, sample } = sampler(asset);
  const [unfold, idle] = asset.animations;
  // The Studio stand extends 10 cm below its anchor. Place its feet on the deck.
  const scale = [105, 78, 82, 92, 102][type];
  const base = joint(mount, 0, 0.1 * scale, 0);
  base.scale.setScalar(scale);
  base.add(asset.scene);
  const color = [0x55e4ff, 0xff5238, 0x65ffa1][team];
  const ring = new T.Mesh(
    new T.RingGeometry(14, 15.5, 32),
    new T.MeshBasicMaterial({ color, side: T.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.65;
  mount.add(ring);
  halo(mount, 0, 4, 0, 52, 15, color, 0.75);
  if (type === 3) {
    // Retain the shield radius and team colors of the combat simulation.
    const dome = new T.Mesh(
      new T.SphereGeometry(150, 36, 16, 0, Math.PI * 2, 0, Math.PI / 2),
      new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.105,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    );
    const rim = new T.Mesh(
      new T.TorusGeometry(150, 1.05, 6, 64, Math.PI),
      new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.72 }),
    );
    mount.add(dome, rim);
  }
  return {
    mount,
    draw(d) {
      mount.visible = true;
      mount.position.set(d.x, -d.y, -8);
      const age = [10, 16, 16, 8, 11][type] - d.life;
      if (age < unfold.duration) sample(unfold.name, age);
      else {
        sample(idle.name, (age - unfold.duration) % idle.duration);
        if (type === 0) {
          const left = Math.cos(d.angle) < 0;
          nodes.HeadUnit.rotation.set(
            0,
            left ? Math.PI : 0,
            -Math.atan2(Math.sin(d.angle), Math.abs(Math.cos(d.angle))),
            "YXZ",
          );
        }
      }
    },
  };
}

export function installations(scene) {
  const all = new Map();
  return (objects, menu) => {
    for (const { mount } of all.values()) mount.visible = false;
    if (menu) return;
    for (const d of objects ?? []) {
      const id = d.team + "-" + d.owner + "-" + d.role;
      if (!all.has(id)) all.set(id, construct(scene, d.role, d.team));
      all.get(id).draw(d);
    }
  };
}

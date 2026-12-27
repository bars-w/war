import * as T from 'three';
import { joint, halo, kit } from '../../../render/engine/finish';
import { instance } from '../../../resources/assets';
import { catalog } from '../../catalog/catalog.data';
import { sampler } from '../../roster/view/fitting';
import type { Device } from '../match/model';

export type InstallationPainter = (objects: readonly Device[] | null | undefined, menu: boolean) => void;

type InstallationRole = 0 | 1 | 2 | 3 | 4;

const stationScale = [105, 78, 82, 92, 102] as const;
const stationLife = [10, 16, 16, 8, 11] as const;
const teamTint = [0x55e4ff, 0xff5238, 0x65ffa1] as const;

function installationRole(value: number): InstallationRole {
  if (value === 0 || value === 1 || value === 2 || value === 3 || value === 4) return value;
  throw new Error('Unknown installation role: ' + value);
}

function construct(scene: T.Scene, type: InstallationRole, team: number) {
  const station = catalog[22 + type];
  if (!station) throw new Error('Missing installation catalog entry: ' + (22 + type));
  const mount = joint(scene);
  const asset = instance(station.id);
  const { nodes, sample } = sampler(asset);
  const [unfold, idle] = asset.animations;
  if (!unfold || !idle) throw new Error('Installation model is missing unfold or idle clip: ' + station.id);
  // The Studio stand extends 10 cm below its anchor. Place its feet on the deck.
  const scale = stationScale[type];
  const base = joint(mount, 0, 0.1 * scale, 0);
  base.scale.setScalar(scale);
  base.add(asset.scene);
  // Out-of-palette teams keep Three's default white, as before.
  const color = teamTint[team] ?? 0xffffff;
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
  const display = joint(mount);
  const marker = kit(display, false);
  if (type === 1 || type === 2) {
    // At ground level the trigger is limited to 15 metres each side.
    for (const s of [-1, 1]) {
      marker.box(s * 44, 4, 10, 2, 8, 1, color);
      marker.box(s * 41, 7, 10, 7, 2, 1, color, s * 0.48);
      for (let j = 0; j < 4; j++) marker.box(s * (18 + j * 6), 1, 8, 3, 1.4, 1, color);
    }
  } else if (type === 4) {
    for (const s of [-1, 1]) {
      for (let j = 0; j < 8; j++) {
        const t = j * 0.176;
        marker.box(s * 90 * Math.cos(t), 90 * Math.sin(t), 0, 1.1, 7, 1, '#69e7b5', s * t);
      }
      marker.box(59 * s, 12, 4, 11, 3, 1, '#75ffd2');
      marker.box(59 * s, 12, 4, 3, 11, 1, '#75ffd2');
    }
  } else if (type === 0) {
    marker.box(39, 0, 6, 15, 1.45, 1, '#ffb454');
    marker.box(51, 0, 6, 4, 1.45, 1, '#ffde82');
  }
  marker.finish();
  return {
    mount,
    draw(d: Device): void {
      mount.visible = true;
      mount.position.set(d.x, -d.y, -8);
      const age = stationLife[type] - d.life;
      display.visible = age >= unfold.duration;
      if (type === 0) {
        display.position.y = 32;
        display.rotation.z = -(d.angle ?? 0);
      } else if (type === 1 || type === 2) {
        display.visible = d.wait <= 0 || Math.sin(age * 17) > 0;
      }
      if (age < unfold.duration) sample(unfold.name, age);
      else {
        sample(idle.name, (age - unfold.duration) % idle.duration);
        if (type === 0) {
          const head = nodes.HeadUnit;
          if (!head) throw new Error('Turret model has no HeadUnit node: ' + station.id);
          const left = Math.cos(d.angle) < 0;
          head.rotation.set(
            0,
            left ? Math.PI : 0,
            -Math.atan2(Math.sin(d.angle), Math.abs(Math.cos(d.angle))),
            'YXZ',
          );
        }
      }
    },
  };
}

export function installations(scene: T.Scene): InstallationPainter {
  const all = new Map<string, ReturnType<typeof construct>>();
  return (objects, menu) => {
    for (const { mount } of all.values()) mount.visible = false;
    if (menu) return;
    for (const d of objects ?? []) {
      const id = d.team + '-' + d.owner + '-' + d.role;
      let installation = all.get(id);
      if (!installation) {
        installation = construct(scene, installationRole(d.role), d.team);
        all.set(id, installation);
      }
      installation.draw(d);
    }
  };
}

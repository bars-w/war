import { shockFronts } from "./impact.js";
import { installations } from "./emplacements.js";
import * as T from "three";
import { spark } from "../engine/finish.js";
import { lineOfFire } from "../../game/physics/physics.js";
import { model } from "../../game/equipment/arsenal.js";
// Recycle tracer and flare instances. Only the two strongest local flashes need point lights.
export function effects(scene) {
  const devices = installations(scene);
  const shock = shockFronts(scene);
  const pool = (geometry, material, size) => {
    const mesh = new T.InstancedMesh(geometry, material, size);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const tmp = new T.Object3D(),
      color = new T.Color();
    return {
      reset() {
        mesh.count = 0;
      },
      draw(x, y, z, w, h, ang, c, strength = 1) {
        if (mesh.count >= size) return;
        tmp.position.set(x, -y, z);
        tmp.rotation.z = ang;
        tmp.scale.set(w, h, 1);
        tmp.updateMatrix();
        mesh.setMatrixAt(mesh.count, tmp.matrix);
        mesh.setColorAt(mesh.count++, color.set(c).multiplyScalar(strength));
      },
      end() {
        if (mesh.count) {
          mesh.instanceMatrix.needsUpdate = true;
          mesh.instanceColor.needsUpdate = true;
        }
      },
    };
  };
  const solids = pool(new T.BoxGeometry(), new T.MeshBasicMaterial(), 1900);
  const shine = pool(
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({
      map: spark,
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
    }),
    1400,
  );
  const mist = pool(
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({
      map: spark,
      transparent: true,
      opacity: 0.39,
      depthWrite: false,
    }),
    420,
  );
  const ring = pool(
    new T.RingGeometry(0.963, 1, 88),
    new T.MeshBasicMaterial({
      transparent: true,
      opacity: 0.72,
      blending: T.AdditiveBlending,
      depthWrite: false,
    }),
    28,
  );
  const lights = [0, 1].map(() => {
    let l = new T.PointLight(0xff933e, 0, 186, 1.7);
    scene.add(l);
    return l;
  });
  return function paint(state, menu, rigs = []) {
    const { B, F, P, events, X, Y, zoom } = state;
    devices(state.devices, menu);
    shock(menu ? [] : events);
    const flashes = [];
    for (let pool of [shine, solids, mist, ring]) pool.reset();
    if (!menu) {
      for (const [index, a] of P.entries()) {
        if (a.dead) continue;
        let x = a.x + Math.cos(a.ang) * 35,
          y = a.y - lineOfFire(a) + Math.sin(a.ang) * 35;
        if (a.flash > 0) {
          const marker = rigs[index]?.muzzlePosition?.();
          if (marker) {
            x = marker.x;
            y = -marker.y;
          }
          const pump = a.flash / 0.06;
          flashes.push({ x, y, i: 3720 * pump });
          shine.draw(x, y, 19, 72, 7, -a.ang, 0xff9638, pump);
          shine.draw(x, y, 20, 39, 36, -a.ang, 0xffad43, pump * 0.41);
        }
        if (a.dash > 0) {
          const angle = Math.atan2(-a.dv, a.du);
          // Parallel tapered cuts follow the dash vector, including diagonal dashes.
          for (const s of [-1, 1]) {
            for (let j = 0; j < 4; j++) {
              const d = 9 + j * 14,
                offset = s * (10 + 2 * j);
              const px = a.x - d * Math.cos(angle) + offset * Math.sin(angle);
              const py =
                a.y - 30 + d * Math.sin(angle) + offset * Math.cos(angle);
              shine.draw(px, py, 3, 44, 5 - j, angle, 0xff4273, 1 - j * 0.2);
              solids.draw(px, py, 2, 14.4, 1.4 - j * 0.31, angle, 0xffb7bf);
            }
          }
          for (let i = 0; i < 6; i++)
            shine.draw(
              a.x - a.du * 0.017 * i,
              a.y - 27 - a.dv * 0.017 * i,
              6,
              59,
              26 - i * 2.9,
              angle,
              0xff6532,
              (6 - i) * 0.18,
            );
        }
        if (a.land > 0 && a.ground) {
          const progress = 1 - a.land / 0.24;
          for (const s of [-1, 1])
            mist.draw(
              a.x + s * (6 + progress * 26),
              a.y - 2 - progress * 6,
              7,
              (1 - progress) * 69,
              21,
              0,
              0xc0dfef,
              0.9,
            );
        }
        // Compressed air is bright near the boots and breaks up behind the jump.
        if (a.liftTime > 0 && a.v < -120) {
          const power = Math.min(1, a.liftTime * 2.35);
          for (const s of [-1, 1]) {
            const length = Math.min(68, Math.max(1, (0.77 - a.liftTime) * 660));
            for (let i = 0; i < 5; i++) {
              const delay = ((i + 0.45) * length) / 5 / Math.abs(a.v);
              const px = a.x + s * (6 + i * 0.92) - a.u * delay;
              const py = a.y + ((i + 0.45) * length) / 5;
              shine.draw(
                px,
                py,
                -6,
                9,
                37,
                -Math.atan2(a.u, -a.v),
                0x51efff,
                power * (1 - i * 0.19),
              );
            }
          }
        }
        if (a.jet)
          shine.draw(a.x - 10 * a.face, a.y - 23, 9, 48, 81, 0, 0x21cfff, 0.55);
        if (a.hit > 0)
          shine.draw(
            a.x,
            a.y - 40,
            25,
            72,
            80,
            0,
            a.armor > 0 ? 0x48cbff : 0xff512d,
            a.hit * 3,
          );
      }
      for (let b of B) {
        let speed = Math.hypot(b.u, b.v),
          ang = Math.atan2(-b.v, b.u);
        let len = Math.min(
          b.rocket ? 34 : 37,
          b.age * speed - [33, 44, 28, 37, 14, 30, 35, 32, 23, 14][b.weapon],
        );
        if (len <= 0) continue;
        let x = b.x - (len * Math.cos(ang)) / 2,
          y = b.y + (len * Math.sin(ang)) / 2;
        if (b.weapon === 7) {
          const spec = model(b.a, 7);
          let k = (b.age * spec.BulletSpeed) / spec.Range;
          shine.draw(x, y, 12, 60 + 84 * k, 24 + 59 * k, ang, 0xff5609, 1.25);
          shine.draw(
            x,
            y,
            11,
            42 + 70 * k,
            15 + 24 * k,
            ang,
            0xffcf37,
            1 - k * 0.63,
          );
          mist.draw(x, y - 38 * k * k, 11, 47, 45, ang, 0x79746e, k);
          continue;
        }
        const tint =
          b.tech === "fire"
            ? 0xff6327
            : b.tech === "energy"
              ? 0x9d8aff
              : b.tech === "chemical"
                ? 0x9bfd6c
                : b.tracer
                  ? [0x88faff, 0xffb33a, 0x76ffb5, 0xbb85ff, 0xec7632][
                      b.tracer % 10
                    ]
                  : b.poison
                    ? 0xcb61ff
                    : b.weapon === 5
                      ? 0x47ffc1
                      : b.rocket
                        ? 0xff963a
                        : b.tech === "chemical"
                          ? 0x9bfd6c
                          : b.tech === "plasma"
                            ? 0xe898ff
                            : b.a.r === 2
                              ? 0x59ffa4
                              : b.a.r
                                ? 0xff4933
                                : 0x50caff;
        solids.draw(
          x,
          y,
          9,
          len,
          b.rocket ? 4 : 1.26,
          ang,
          b.rocket ? 0xffd385 : 0xfff8d8,
        );
        if (b.tech === "fire") {
          shine.draw(x, y, 11, len * 3.1, 21, ang, 0xff5d19, 0.8);
          mist.draw(x, y, 10, len * 1.6, 13, ang, 0xff9a32, 0.65);
        }
        shine.draw(x, y, 12, len * 2.35, b.rocket ? 29 : 9, ang, tint, 0.98);
        shine.draw(
          b.x,
          b.y,
          10,
          b.rocket ? 96 : 19,
          b.rocket ? 83 : 12,
          ang,
          tint,
          0.98,
        );
        if (b.rocket) {
          const v = Math.cos(ang),
            u = Math.sin(ang);
          solids.draw(b.x - 6 * v, b.y + 6 * u, 14, 15, 5.2, ang, 0x493733);
          solids.draw(b.x - 2 * v, b.y + 2 * u, 15, 3.8, 5.41, ang, 0xea7325);
          shine.draw(b.x - 24 * v, b.y + 24 * u, 16, 101, 44, ang, 0xff6821, 1);
          for (let s of [-1, 1])
            solids.draw(
              b.x - 11 * v + s * 3 * u,
              b.y + 11 * u + s * 3 * v,
              16,
              6.6,
              2.2,
              ang + 0.46 * s,
              0x62697c,
            );
        }
        if (b.rocket)
          for (let i = 1; i < 12; i++) {
            let u = i * 13;
            if (u > b.age * speed) break;
            mist.draw(
              x - u * Math.cos(ang),
              y + u * Math.sin(ang),
              4,
              22 + i * 3,
              11 + i * 3,
              ang,
              0xb7bec5,
            );
          }
      }
      for (let f of F) {
        let a = Math.atan2(-f.v, f.u),
          k = Math.min(1, f.l * 7);
        solids.draw(
          f.x,
          f.y,
          13,
          Math.min(11, 0.025 * Math.hypot(f.u, f.v)) * k,
          k * 1.04,
          a,
          f.f,
        );
        shine.draw(f.x, f.y, 15, 16 * k, 8 * k, a, f.f, 0.87);
      }
      for (let e of events) {
        let t = e.age,
          x = e.x,
          y = e.y;
        if (e.type === "pulse") {
          if (t < 0.43) {
            let r = 15 + 166 * t;
            ring.draw(x, y, 24, r, r, 0, e.tint, 1 - t / 0.43);
            shine.draw(x, y, 21, 101, 103, 0, e.tint, (0.43 - t) * 1.24);
          }
          continue;
        }
        if (e.type === "metal") {
          if (t < 0.27) {
            const f = 1 - t / 0.27;
            shine.draw(x, y, 20, 74 * f, 47 * f, 0, 0xff9f35, f);
            // Fast ricochet sparks arc under gravity, with a bright leading edge.
            for (let i = 0; i < 6; i++) {
              const azimuth = i * 2.4 + x * 0.19 + y * 0.23;
              const u = Math.cos(azimuth) * (110 + i * 23),
                v = -75 - 122 * Math.abs(Math.sin(azimuth));
              const px = x + u * t,
                py = y + v * t + 590 * t * t;
              const angle = Math.atan2(-v - 1180 * t, u);
              solids.draw(px, py, 16, 12 * f, f * 1.35, angle, 0xffda8c);
              shine.draw(px, py, 17, 28 * f, 6 * f, angle, 0xff7929, f);
            }
            mist.draw(
              x,
              y - 65 * t,
              10,
              26 * f + 18,
              36 + 47 * t,
              0,
              0x8ea0ab,
              f,
            );
          }
          continue;
        }
        if (e.type === "case") {
          if (t < 0.34) {
            const length =
              [31, 39, 26, 34, 11, 30, 35, 32, 23, 14][e.weapon] + t * 51;
            const m = 1 - t / 0.34;
            const u = x + Math.cos(e.angle) * length,
              v = y + Math.sin(e.angle) * length - 37 * t;
            mist.draw(
              u,
              v,
              17,
              53 * m + 22,
              27 + 70 * t,
              -e.angle,
              0xe2dac3,
              m * 0.91,
            );
            mist.draw(
              u + 3,
              v - 8,
              17,
              47 * m + 11,
              34 + 70 * t,
              t * 2,
              0xcecfce,
              m * 0.65,
            );
          }
          if (t < 0.44)
            solids.draw(
              x + e.vx * t,
              y + e.vy * t + 730 * t * t,
              8,
              3,
              1,
              t * 33,
              0xe89c41,
            );
          continue;
        }
        const fade = Math.max(0, 1 - t * 2.7);
        if (fade > 0) {
          // Keep the expanding rim and travelling sparks legible after the flash.
          const core = fade * fade * fade;
          flashes.push({ x, y, i: 8600 * core });
          const r = 133 * (e.scale ?? 1) * (1 - Math.exp(-11 * t));
          ring.draw(x, y, 12, r, r, 0, 0xffb66e, fade * 0.52);
          for (let i = 0; i < 12; i++) {
            const angle = i * 2.4;
            shine.draw(
              x + 0.5 * r * Math.cos(angle),
              y - 0.5 * r * Math.sin(angle),
              23,
              1.28 * r,
              8,
              angle,
              0xff8e36,
              fade * 0.29,
            );
          }
          shine.draw(x, y, 30, 188, 118, 0, 0xff6826, fade * 0.34);
          shine.draw(x, y, 32, 118 * fade, 86 * fade, 0, 0xffec96, core * 1.03);
          shine.draw(x, y, 33, 233 * fade, 11, 0, 0xffc777, core);
        }
        for (let i = 0; i < 14; i++) {
          let angle = 2.4 * i,
            r = (1 - Math.exp(-7 * t)) * (26 + 4 * i);
          let u = x + r * Math.cos(angle),
            v = y + r * Math.sin(angle) - 45 * t;
          if (fade > 0)
            shine.draw(
              u,
              v,
              17,
              44 * fade + 10,
              14 * fade + 6,
              angle,
              0xff9430,
              fade * 0.92,
            );
          if (t > 0.03 && t < 1)
            mist.draw(
              u,
              v,
              16,
              (33 + 110 * t) * (1 - t),
              145 * (1 - t),
              angle,
              0x34383b,
            );
        }
      }
    }
    const visible = flashes
      .filter(
        (f) =>
          f.x > X - 70 &&
          f.x < X + 1280 / zoom + 70 &&
          f.y > Y - 80 &&
          f.y < Y + 720 / zoom + 80,
      )
      .sort((a, b) => b.i - a.i);
    lights.forEach((l, i) => {
      const f = visible[i];
      l.intensity = f ? f.i : 0;
      if (f) l.position.set(f.x, -f.y, 17);
    });
    for (let pool of [shine, solids, mist, ring]) pool.end();
  };
}

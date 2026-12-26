import * as T from "three";
import polarURL from "../art/polar.png";
import cityURL from "../art/city.png";
import { halo, kit, joint } from "./finish.js";
const snow = 0xeaf9ff,
  dark = 0x182535,
  steel = 0x4a6179,
  trim = 0x91a3b8,
  orange = 0xe65d1c,
  aqua = 0x4affff,
  rose = 0xff4c94;
const loader = new T.TextureLoader();
const skyMaps = [loader.load(cityURL), loader.load(polarURL)];
function panorama(bay, polar) {
  const map = skyMaps[Number(polar)];
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const layer = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.MeshBasicMaterial({
      map,
      fog: false,
      color: polar ? 0xc1cfdf : 0xe1e4ff,
    }),
  );
  bay.add(layer);
  // Slight parallax relative to the playable decks. The shifted projection used
  // for the handrail tops also shifts the optical centre of every distant plane.
  return ({ X, Y, zoom }) => {
    const w = 1280 / zoom,
      h = 720 / zoom,
      x = X + w / 2,
      y = Y + h / 2;
    const depth = 1800,
      k = 1 + depth / 1400;
    const fw = w * k * 1.81,
      fh = fw / (1916 / 822);
    layer.position.set(
      x - (x - 1300) * 0.00026 * fw,
      -y - (210 * depth) / 1400 + (y - 540) * 0.00024 * fh - 0.032 * fh,
      -depth,
    );
    layer.scale.set(fw, fh, 1);
  };
}
function weather(bay, polar, rand) {
  const n = polar ? 2350 : 3350;
  const geo = new T.BufferGeometry(),
    pts = [],
    offsets = [];
  for (let i = 0; i < n; i++) {
    const x = rand(3250) - 280,
      y = -rand(1360),
      z = rand(770) - 658;
    pts.push(x, y, z);
    offsets.push(rand(1), 0);
    if (!polar) {
      pts.push(x + 3, y + 22, z);
      offsets.push(offsets.at(-2), 1);
    }
  }
  geo.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
  geo.setAttribute("seed", new T.Float32BufferAttribute(offsets, 2));
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { t: { value: 0 } },
    vertexShader: `
 uniform float t;attribute vec2 seed;varying float fog;
 void main(){
 vec3 p=position;
 float speed=.67+seed.x*.83;
 p.y=140.-mod(t*speed*${polar ? "56." : "538."}+120.-p.y+22.*seed.y,1360.)+22.*seed.y;
 p.x=mod(p.x+320.-3.*seed.y-t*speed*${polar ? "65." : "72."},3250.)-320.+3.*seed.y;
 ${polar ? "p.x+=sin(t*1.3+seed.x*27.)*12.;" : ""}
 vec4 eye=modelViewMatrix*vec4(p,1.);
 gl_Position=projectionMatrix*eye;
 gl_PointSize=clamp(speed*4050./(-eye.z),1.,6.);
 fog=(1.-seed.y*.94)*(.22+.64*seed.x)*(.75+p.z*.00065);
 }`,
    fragmentShader: polar
      ? `
 varying float fog;
 void main(){gl_FragColor=vec4(.9,.96,1.,fog*(1.-smoothstep(.07,.53,length(gl_PointCoord-.5))));}
 `
      : `varying float fog;void main(){gl_FragColor=vec4(.58,.8,1.,fog*.32);}`,
  });
  const obj = polar ? new T.Points(geo, mat) : new T.LineSegments(geo, mat);
  obj.frustumCulled = false;
  bay.add(obj);
  return (time) => (mat.uniforms.t.value = time);
}
function drift(parent, x, y, u, v) {
  const cols = Math.ceil((u - x) / 9),
    geo = new T.PlaneGeometry(1, 1, cols, 4);
  const p = geo.attributes.position,
    colors = [];
  for (let i = 0; i < p.count; i++) {
    const a = p.getX(i) + 0.5,
      b = (0.5 - p.getY(i)) * 4,
      px = x + (u - x) * a;
    const cap = 1.55 + 1.9 * Math.sin(px * 0.057) + 0.87 * Math.cos(px * 0.29);
    const py = [-1.6, -4.6 - cap, -2.3, -1.85, 4 + cap][b];
    p.setXYZ(i, px, -(y + (v - y) * a + py), [-84, -62, -43, 36, 41][b]);
    const c = new T.Color(
      [0x7990b3, 0xc5d5e0, 0x99b3ce, 0xc3d3de, 0x6988a9][b],
    );
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  parent.add(
    new T.Mesh(
      geo,
      new T.MeshStandardMaterial({
        vertexColors: true,
        side: T.DoubleSide,
        roughness: 0.83,
      }),
    ),
  );
}
export function outerDeck(
  { bay, part, panel, cable, pipe, level },
  details,
  rand,
) {
  const polar = level.id === "polar",
    accent = polar ? orange : rose;
  const updateSky = panorama(bay, polar),
    storm = weather(bay, polar, rand);
  const movers = [];
  const strip = (x, y, z, w, h, color) =>
    part(x, y, z, w, h, 2, color, 0, true);
  const light = (x, y, z, w, h, color, alpha = 0.7) =>
    halo(bay, x, -y, z, w, h, color, alpha);
  const bar = (x, y, u, v, z, w, c, lit = false) =>
    part(
      (x + u) / 2,
      (y + v) / 2,
      z,
      Math.hypot(u - x, v - y),
      w,
      w,
      c,
      -Math.atan2(v - y, u - x),
      lit,
    );
  // A lattice column has a real open core. Cables and counterweights sit behind the fighters.
  function truss(x, y, b, w, z, c) {
    for (const s of [-1, 1]) {
      part(x + (s * w) / 2, (b + y) / 2, z, 9, b - y, 17, c);
      part(x + s * (w / 2 + 6), (b + y) / 2, z + 4, 3, b - y, 4, trim);
    }
    const n = Math.ceil((b - y) / (w * 1.42));
    for (let j = 0; j < n; j++) {
      const t = y + ((b - y) * j) / n,
        u = y + ((b - y) * (j + 1)) / n,
        d = ((j % 2 ? 1 : -1) * w) / 2;
      bar(x - d, t, x + d, u, z, 6, c);
      part(x, t, z + 2, w + 18, 7, 21, dark);
      if (j % 3 === 0)
        strip(x, t + 1, z + 14, w * 0.55, 2.1, polar ? 0xff963a : aqua);
    }
  }
  function rooms(x, y, z, w, h, tint) {
    part(x, y, z - 52, w, h, 85, dark);
    const n = Math.round(w / 72),
      m = Math.ceil(h / 76);
    for (let j = 0; j < m; j++)
      for (let k = 0; k < n; k++) {
        const px = x - w / 2 + ((k + 0.5) * w) / n,
          py = y - h / 2 + ((j + 0.5) * h) / m;
        panel(px, py, z - 8, w / n - 1, h / m - 1, (j + k + 2) % 4, tint);
        if ((j + 2 * k) % 3 !== 2) {
          part(px, py - 6, z - 6, w / n - 14, (h / m) * 0.35, 5, dark);
          for (let q = -1; q <= 1; q++) {
            if (rand(1) < 0.25) continue;
            strip(
              px + ((q * w) / n) * 0.235,
              py - 6,
              z - 2,
              (w / n) * 0.19,
              (h / m) * 0.22,
              rand(1) > 0.38 ? 0xffc478 : 0x7dbbd1,
            );
          }
        }
      }
    for (const sign of [-1, 1]) {
      part(x + (w / 2) * sign, y, z, 8, h + 8, 12, tint);
      if (!polar) {
        const px = x + sign * (w / 2 - 9);
        part(px, y, z + 8, 14, h, 7, dark);
        for (let j = 0; j < m; j++) {
          const py = y - h / 2 + ((j + 0.53) * h) / m;
          strip(px, py, z + 13, 3, h / m - 9, sign === 1 ? rose : aqua);
          part(x, py + (h / m) * 0.33, z + 4, w - 26, 3, 7, steel);
        }
      }
    }
    part(x, y - h / 2, z, w + 21, 9, 20, polar ? snow : steel);
    strip(x, y - h / 2 + 7, z + 5, w * 0.8, 3, polar ? 0xff963a : rose);
  }
  function antenna(x, y, z, h) {
    part(x, y - h * 0.39, z, 5, h * 0.78, 5, steel);
    for (let i = 0; i < 6; i++)
      part(
        x,
        y - h * (0.08 + i * 0.13),
        z,
        6,
        h * 0.064,
        6,
        i % 2 ? trim : orange,
      );
    part(x, y - h * 0.84, z, 1.8, h * 0.32, 1.8, trim);
    strip(x, y - h, z, 4, 4, 0xff6055);
    light(x, y - h, z + 3, 33, 38, 0xff3a12, 0.97);
  }
  for (const s of [-1, 1]) {
    const at = (x) => (s < 0 ? x : 2600 - x);
    if (polar) {
      // Each flank carries a separate radio station and aerial mast.
      rooms(at(96), 728, -270, 275, 392, 0x899aa3);
      truss(at(109), 162, 546, 41, -320, orange);
      antenna(at(109), 165, -320, 133);
      bar(at(109), 260, at(326), 519, -319, 2, steel);
      bar(at(109), 317, at(-40), 522, -319, 2, steel);
      rooms(at(464), 1114, -430, 422, 348, 0x9caeae);
      truss(at(494), 514, 889, 55, -182, steel);
      truss(at(823), 315, 1302, 72, -312, steel);
      antenna(at(782), 307, -152, 119);
      antenna(at(805), 307, -146, 68);
      // Industrial V-shaped trestles support the span above the flooded cut.
      bar(at(876), 833, at(1250), 1135, -124, 28, steel);
      bar(at(1176), 658, at(876), 1060, -174, 21, steel);
      for (let q = 0; q < 2; q++) {
        const z = -425 - q * 24;
        cable(at(88), 250, at(823), 76, 136 + q * 7, z, 2.7);
      }
    } else {
      // The gameside facades are separate from the skyline and the elevated rail.
      rooms(at(54), 616, -214, 246, 1120, 0x4e627b);
      rooms(at(498), 966, -540, 271, 837, 0x4c4875);
      rooms(at(732), 1118, -407, 257, 479, 0x514f6d);
      antenna(at(152), 222, -178, 160);
      truss(at(481), 532, 1214, 48, -219, 0x344961);
      truss(at(1193), 551, 1276, 67, -199, 0x344961);
      for (const k of [0, 1, 2]) {
        const x = at(132 + k * 26);
        part(x, 660, -157, 11, 1018, 12, steel, 0, false, pipe);
        strip(x, 598, -148, 3, 397, k === 1 ? rose : aqua);
        for (let j = 0; j < 7; j++)
          part(x, 174 + j * 145, -153, 17, 14, 18, dark, 0, false, pipe);
      }
      const sx = at(310);
      for (let j = 0; j < 3; j++) {
        const x = at(300 + j * 26),
          y = 385 + j * 17;
        strip(x, y, -410, 6, 284, j % 2 ? aqua : rose);
        light(x, y, -407, 58, 420, j % 2 ? aqua : rose, 0.43);
      }
      truss(at(932), 177, 760, 28, -278, 0x29354b);
      antenna(at(932), 177, -278, 84);
      for (const y of [286, 692]) {
        cable(at(7), y, at(932), -90, 126, -276, 3.8);
        cable(at(7), y + 9, at(932), -90, 129, -276, 1.72);
      }
      part(sx, 592, -150, 165, 52, 22, dark);
      details.paint(
        sx,
        592,
        -135,
        159,
        47,
        s < 0 ? "ПИРС  04" : "ПИРС  09",
        "ОТГРУЗКА",
        s < 0 ? "#81f1ff" : "#ff8cb4",
        true,
      );
      light(sx, 601, -133, 316, 68, s < 0 ? aqua : rose, 0.27);
      for (const xx of [192, 712, 1524]) {
        truss(at(xx), 755, 1289, 54, -612, 0x30374b);
      }
    }
  }
  if (polar) {
    details.paint(1300, 645, 43, 142, 32, "ПИК  /  31", "", "#ffb56b", true);
    // A moving gondola suspended from two cables.
    for (const n of [0, 1])
      cable(-400, 432 + n * 9, 3030, -120, 105, -795, 2.3);
    const pod = joint(bay);
    const k = kit(pod, false);
    k.box(0, -29, 0, 86, 42, 38, 0xe66b23);
    k.box(0, -24, 0, 82, 21, 39, 0x1d354a);
    k.box(0, -9, 0, 98, 8, 43, steel);
    k.box(0, 0, 0, 11, 31, 9, dark);
    for (const n of [-1, 0, 1]) k.box(n * 24, -24, 20, 20, 13, 2, "#fdbd70");
    k.finish();
    movers.push((t) => {
      const a = ((t * 32 + 610) % 3430) / 3430;
      pod.position.set(
        -400 + a * 3430,
        -432 + 120 * a - 420 * a * (1 - a),
        -793,
      );
    });
    for (const x of [1155, 1445]) {
      part(x, 595, -133, 12, 158, 14, orange);
      strip(x, 526, -124, 14, 6, 0xff672e);
      light(x, 526, -121, 61, 73, 0xff6217);
    }
    cable(1156, 535, 1444, 0, 16, -134, 1.6);
    // Windsocks: alternating tapered sections.
    for (const x of [480, 2130]) {
      part(x, 461, -130, 4, 112, 4, steel);
      for (let k = 0; k < 7; k++)
        part(
          x - 5 - k * 9,
          410 + k * 1.83,
          -130,
          10,
          19 - 1.6 * k,
          16 - k,
          k % 2 ? trim : orange,
          0.17,
        );
    }
  } else {
    // A passing commuter train and its reflection lights run behind the playable street.
    part(1300, 752, -596, 3910, 24, 124, 0x273148);
    strip(1300, 751, -531, 3844, 3, rose);
    for (let i = 0; i < 36; i++)
      part(i * 95 - 180, 742, -522, 49, 9, 5, 0x455973);
    const metro = joint(bay),
      cars = kit(metro, false);
    for (let i = 0; i < 5; i++) {
      const x = i * 222;
      cars.box(x, 0, 0, 219, 65, 58, 0x293950);
      cars.box(x, 4, 29, 206, 29, 4, 0x0c1327);
      cars.box(x, -14, 31, 215, 3, 1, "#e35e85");
      cars.box(x, -25, 0, 156, 18, 40, dark);
      for (let k = -3; k <= 3; k++)
        cars.box(x + k * 27, 5, 32, 21, 17, 1, k % 3 ? "#f59e73" : "#5bb1d3");
    }
    cars.finish();
    light(0, 850, -330, 1544, 197, 0x9a48dc, 0.29);
    halo(metro, 1002, 6, 30, 123, 83, aqua, 0.81);
    movers.push((t) =>
      metro.position.set(((t * 322 + 123) % 7400) - 2080, -701, -586),
    );
    for (const x of [1093, 1507]) {
      truss(x, 74, 543, 32, -192, 0x283549);
      strip(x, 383, -176, 4, 211, rose);
      light(x, 393, -174, 53, 362, 0xff3187, 0.72);
      cable(x, 62, x < 1300 ? 766 : 1834, 428, 49, -186, 5);
    }
    details.paint(1300, 555, 47, 181, 32, "ДОК   /   42", "", "#ee80a7", true);
  }
  // Ice caps or inset navigational edge lights follow the collision segments.
  const frost = new T.ConeGeometry(0.5, 1, 6).rotateZ(Math.PI);
  for (const [x, y, u, v, d, k] of level.floors) {
    if (k === "wall" || k === "vent" || k === "roof") continue;
    if (polar && k !== "cargo") drift(bay, x, y, u, v);
    const n = Math.ceil((u - x) / 84);
    for (let j = 0; j < n; j++) {
      const a = x + ((j + 0.02) * (u - x)) / n,
        b = x + ((j + 0.98) * (u - x)) / n;
      const ay = y + ((v - y) * (j + 0.02)) / n,
        by = y + ((v - y) * (j + 0.98)) / n;
      if (polar) {
        bar(a, ay + 2, b, by + 2, 40, 4.7, snow);
        bar(a, ay - 0.21, b, by - 0.21, -47, 2.88, snow);
        if (k !== "base" && j % 3 !== 1) {
          for (let i = 0; i < 6; i++) {
            const t = rand(0.76),
              h = 5 + rand(19);
            part(
              a + (b - a) * t,
              ay + (by - ay) * t + d + h * 0.5 - 2,
              34,
              2 + rand(4),
              h,
              4,
              0xc0e5f6,
              0,
              false,
              frost,
            );
          }
        }
        if (j % 4 === 0)
          bar(
            a,
            ay + 10,
            a + (b - a) * 0.53,
            ay + 10 + (by - ay) * 0.53,
            39,
            4,
            orange,
          );
      } else {
        bar(a, ay + 4, b, by + 4, 39, 2.7, j % 4 ? 0x79deff : rose, true);
        bar(a, ay + d - 3, b, by + d - 3, 40, 2, j % 3 ? rose : aqua, true);
        if (j % 3 === 1)
          light((a + b) / 2, (ay + by) / 2 + d - 3, 45, 99, 48, rose, 0.49);
      }
    }
  }
  pads(level, part, strip, bar, light, movers);
  return (t, state) => {
    updateSky(state);
    storm(t);
    for (const move of movers) move(t);
  };
}

export function pads(level, part, strip, bar, light, movers) {
  for (const [x, y] of level.pads ?? []) {
    part(x, y + 3, -2, 79, 9, 78, dark);
    strip(x, y + 1, 43, 76, 3, aqua);
    for (const s of [-1, 1]) {
      part(x + 36 * s, y - 8, -10, 5, 19, 21, steel);
      strip(x + 36 * s, y - 9, 3, 3, 18, aqua);
      for (let i = 0; i < 5; i++)
        part(
          x + s * 19,
          y - 0.94,
          -35 + i * 16,
          22,
          1.74,
          4,
          0x61eaff,
          0,
          true,
        );
      for (let j = 0; j < 3; j++)
        bar(
          x,
          y - 48 + j * 12,
          x + s * 14,
          y - 39 + j * 12,
          -12,
          3.6,
          aqua,
          true,
        );
    }
    const shine = light(x, y - 27, -9, 124, 136, aqua, 0.54);
    movers.push(
      (t) => (shine.material.opacity = 0.52 + 0.19 * Math.sin(t * 5)),
    );
  }
}

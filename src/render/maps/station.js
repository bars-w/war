import * as T from "three";
import { mural, reef } from "./ocean.js";
import { ironwork } from "./ironwork.js";
import { fittings } from "./architecture.js";
import { halo, spark } from "../engine/finish.js";

const { cos, sin, PI } = Math;
const iron = 0x203339,
  brass = 0xaa733e,
  patina = 0x31615e,
  dark = 0x101b20,
  trim = 0x728483,
  black = 0x081217,
  warm = 0xffac43,
  cold = 0x67ffe0,
  orange = 0xc55d24;
const archMat = new T.MeshStandardMaterial({
  color: 0x172b32,
  roughness: 0.72,
  metalness: 0.43,
  side: T.DoubleSide,
});
const lampT = document.createElement("canvas");
lampT.width = lampT.height = 128;
const pen = lampT.getContext("2d");
for (let j = 0; j < 128; j++) {
  const u = j / 128,
    r = 8 + u * 56,
    g = pen.createLinearGradient(64 - r, 0, 64 + r, 0);
  for (const [x, a] of [
    [0, 0],
    [0.15, 0.22],
    [0.5, 0.9],
    [0.85, 0.22],
    [1, 0],
  ])
    g.addColorStop(x, "rgba(255,255,255," + a * (1 - u) ** 1.6 + ")");
  pen.fillStyle = g;
  pen.fillRect(0, j, 128, 1);
}
const beamMap = new T.CanvasTexture(lampT);
function cutout(parent, x, y, z, w, h, rx, ry) {
  // A continuous solid spandrel fills the corners outside the elliptic pressure glass.
  const vertices = [],
    segments = 96;
  for (let i = 0; i < segments; i++) {
    const pts = [];
    for (const a of [(i * 2 * PI) / segments, ((i + 1) * 2 * PI) / segments]) {
      const dx = rx * cos(a),
        dy = ry * sin(a),
        k = Math.min(w / Math.abs(dx), h / Math.abs(dy));
      pts.push([x + dx, -y + dy, z], [x + k * dx, -y + k * dy, z]);
    }
    for (const j of [0, 1, 2, 2, 1, 3]) vertices.push(...pts[j]);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  g.computeVertexNormals();
  parent.add(new T.Mesh(g, archMat));
}
function deck(parts, f) {
  const { box, glow, pin, bar, tube, ball, post } = parts;
  const [x, y, u, v, d, k] = f,
    w = u - x,
    c = (x + u) / 2;
  if (k === "roof" || k === "wall") {
    box(c, y + d / 2, -22, w, d, 126, black);
    if (w < 128 && d > 500) {
      const xb = x < 0 ? u - 5 : x + 5;
      post(xb, y + d / 2, -59, 28, d, patina);
      for (let q = y + 40; q < y + d; q += 96) {
        post(xb, q, -59, 33, 12, brass);
        glow(xb, q - 21, -40, 4, 21, 3, warm);
      }
    }
    box(c, y + d - 5, 24, w, 10, 37, iron);
    for (let a = x + 18; a < u; a += 53) pin(a, y + d - 5, 43, 5, 3, brass);
    return;
  }
  if (k === "cargo" || k === "vent") {
    const vent = k === "vent";
    box(c, y + d / 2, -22, w, d, 110, iron);
    box(c, y + d / 2, 36, w - 7, d - 7, 7, black);
    for (let i = 0; i < 6; i++)
      box(
        c,
        y + 8 + ((d - 16) / 6) * i,
        39,
        w - 17,
        3,
        5,
        vent ? trim : patina,
      );
    for (const s of [-1, 1]) {
      const a = c + s * (w / 2 - 5);
      box(a, y + d / 2, -17, 8, d - 3, 119, vent ? brass : trim);
      for (const b of [y + 6, y + d - 6]) pin(a, b, 44, 4, 3, dark);
    }
    box(c, y + 2, -17, w - 3, 4, 122, brass);
    box(c, y + d - 4, 38, w, 8, 7, iron);
    box(c, y + d / 2, 43, w * 0.46, 14, 6, dark);
    glow(c, y + d / 2, 46, w * 0.27, 3, 2, vent ? warm : cold);
    if (vent)
      for (let a = x + 7; a < u - 4; a += 11)
        box(a, y + d - 4, 42, 6, 8, 2, orange, -0.48);
    return;
  }
  const stairs = y !== v;
  const count = Math.ceil(w / (stairs ? 14 : 85)),
    step = w / count;
  const top = (a) => y + ((a - x) * (v - y)) / w;
  if (stairs) {
    bar(x, y + d * 0.6, u, v + d * 0.6, -21, d * 0.73, 97, dark);
    for (const side of [-54, 37]) {
      bar(x, y + 15, u, v + 15, side, 15, 9, iron);
      tube(x, y + 10, u, v + 10, side + 5, 4, brass);
      tube(x, y + d - 6, u, v + d - 6, side + 3, 7, patina);
    }
  } else {
    box(c, y + d / 2, -40, w, d, 141, black);
    box(c, y + 7, -37, w, 12, 152, iron);
    box(c, y + 18, 33, w, 9, 10, dark);
    box(c, y + 12, 39, w, 2, 5, brass);
    box(c, y + d - 7, 33, w, 10, 14, iron);
    box(c, y + d - 4, 40, w, 2, 3, patina);
  }
  for (let i = 0; i < count; i++) {
    const a = x + (i + 0.5) * step,
      b = top(a);
    box(
      a,
      b + (stairs ? 7 : 2),
      -38,
      step + 0.1,
      stairs ? 14 : 4,
      150,
      stairs ? iron : patina,
    );
    box(a, b, -38, step - 0.9, 1.3, 146, stairs ? trim : 0x596362);
    box(a, b + 1, 36, step - 0.55, 2, 5, stairs ? brass : trim);
    if (stairs) {
      if (i % 3 === 0) pin(a, b + 16, 43, 4, 2, brass);
      continue;
    }
    for (let n = 0; n < 3; n++)
      box(a, b - 0.56, 28 - n * 4, step - 1, 0.38, 1.3, dark);
    const p = Math.min(39, d * 0.5 + 3);
    box(a, b + p, 32, step - 6, Math.min(24, d - 24), 7, iron);
    box(a, b + p, 35, step - 12, Math.min(19, d - 30), 6, dark);
    for (let j = 0; j < 6; j++)
      box(
        a + (j - 2.5) * step * 0.1,
        b + p,
        38,
        2.1,
        Math.min(17, d - 31),
        2,
        0x354748,
        -0.4,
      );
    for (const s of [-1, 1]) {
      const q = a + s * (step / 2 - 5);
      pin(q, b + 8, 40, 4, 3, brass);
      pin(q, b + p, 40, 4, 3, trim);
    }
    if (i % 3 === 1 || count === 1) glow(a, b + 6, 40, step * 0.36, 2, 1, cold);
  }
  if (k === "base" || k === "bay") return;
  // Round balusters and a wrapped rail in the rear lane of the gallery.
  const bars = Math.ceil(w / 55);
  for (let i = 0; i <= bars; i++) {
    const a = x + (i * w) / bars;
    tube(a, top(a), a, top(a) - 40, -48, 4.6, iron);
    ball(a, top(a) - 38, -48, 7, 7, 7, brass);
  }
  tube(x, y - 38, u, v - 38, -48, 5, brass);
  tube(x, y - 21, u, v - 21, -48, 2.4, patina);
}
export function station(root, level) {
  const p = ironwork(root),
    { box, bar, glow, pin, tube, post, arc, ball, rim, path } = p;
  const animate = [],
    signs = fittings({ bay: root, level });
  const swim = reef(root);
  const plate = (x, y, w, text, sub, tint = "#ffdca2") =>
    signs.paint(x, y, -65, w, w / 4, text, sub, tint, true);
  function light(x, y, z, c = warm, w = 45, len = 182, angle = 0) {
    box(x, y - 3, z, w + 14, 12, 16, black);
    box(x, y + 1, z + 2, w + 5, 6, 14, brass);
    glow(x, y + 3, z + 10, w, 4, 3, c);
    if (y < 820) {
      const ceiling = level.floors
        .filter((f) => f[0] <= x && f[2] >= x)
        .map((f) => f[1] + ((f[3] - f[1]) * (x - f[0])) / (f[2] - f[0]) + f[4])
        .filter((v) => v < y);
      const a = Math.max(16, ...ceiling);
      for (const d of [-1, 1])
        tube(x + d * w * 0.4, a - 30, x + d * w * 0.4, y, z, 2.4, iron);
    }
    halo(root, x, -y - 5, z + 15, w * 4, 75, c, 0.82);
    const lamp = new T.Mesh(
      new T.PlaneGeometry(len * 1.12, len),
      new T.MeshBasicMaterial({
        map: beamMap,
        color: c,
        depthWrite: false,
        transparent: true,
        opacity: 0.49,
        blending: T.AdditiveBlending,
      }),
    );
    root.add(lamp);
    lamp.position.set(
      x + (sin(angle) * len) / 2,
      -y - 4 - (cos(angle) * len) / 2,
      z + 9,
    );
    lamp.rotation.z = angle;
    halo(root, x + sin(angle) * len, -y - len, z + 11, 205, 51, c, 0.45);
    return lamp;
  }
  function column(x, a, b, w = 60, z = -112, c = patina) {
    const h = b - a;
    post(x, (a + b) / 2, z, w, h, iron);
    for (const d of [-1, 1]) {
      const q = x + w * 0.42 * d;
      post(q, (a + b) / 2, z + w * 0.33, w * 0.23, h - 9, c);
      tube(q, a + 7, q, b - 7, z + w * 0.46, 3, brass);
      for (const side of [a + 27, b - 27]) {
        post(q, side, z + w * 0.32, w * 0.32, 18, brass);
        pin(q, side, z + w * 0.51, 7, 5, dark);
      }
    }
    for (const y of [a + 8, a + 40, b - 40, b - 8]) {
      post(x, y, z, w + 12, 13, iron);
      post(x, y + 5, z, w + 13, 3, brass);
    }
    const n = Math.floor(h / 98);
    for (let i = 1; i < n; i++) {
      const y = a + (i * h) / n;
      box(x, y, z + w * 0.49, w * 0.52, 18, 6, dark);
      glow(x, y, z + w * 0.5 + 4, w * 0.29, 2.4, 2, cold);
    }
  }
  function vault(x, y, rx, ry, w, h) {
    cutout(root, x, y, -176, w, h, rx, ry);

    for (const [off, z, d, c] of [
      [-2, -199, 26, dark],
      [1, -161, 15, brass],
      [16, -147, 34, iron],
      [28, -128, 10, brass],
      [41, -133, 19, dark],
      [51, -134, 6, patina],
    ])
      arc(x, y, rx + off, ry + off, z, d, c, 0, 2 * PI, false, 72);
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * 2 * PI,
        u = x + (rx + 16) * cos(a),
        v = y - (ry + 16) * sin(a);
      pin(u, v, -124, 12, 7, dark);
      pin(u, v, -119, 7, 5, brass);
      if (i % 4 === 0) {
        arc(
          x,
          y,
          rx + 38,
          ry + 38,
          -121,
          3,
          cold,
          a - 0.081,
          a + 0.081,
          true,
          5,
        );
        halo(
          root,
          x + (rx + 38) * cos(a),
          -y + (ry + 38) * sin(a),
          -103,
          118,
          69,
          cold,
          0.39,
        );
      }
    }
    for (let i of [-0.73, 0.73]) {
      const lo = ry * Math.sqrt(1 - i * i);
      tube(x + i * rx, y - lo, x + i * rx, y + lo, -199, 12, iron);
      tube(x + i * rx + 3, y - lo, x + i * rx + 3, y + lo, -191, 3, brass);
    }
    const rain = new T.Mesh(
      new T.CircleGeometry(1, 72),
      new T.ShaderMaterial({
        uniforms: { u: { value: 0 } },
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
        vertexShader: `varying vec2 coord;void main(){coord=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `uniform float u;varying vec2 coord;
    void main(){vec2 p=coord;float r=dot(p,p);float s=cos(17.*p.x-6.*p.y+u*.36+sin(u*.22+p.y*2.));
     float m=.16*pow(max(0.,s),7.)*max(0.,p.y+.26)+.25*pow(r,6.);
     gl_FragColor=vec4(.13,.74,.85,m);}`,
      }),
    );
    rain.scale.set(rx, ry, 1);
    rain.position.set(x, -y, -211);
    root.add(rain);
    animate.push((t) => (rain.material.uniforms.u.value = t));
    halo(root, x, -y + ry * 0.75, -206, rx * 1.6, ry * 1.4, 0x32dcff, 0.35);
  }
  function turbine(x, y, r, z, speed) {
    pin(x, y, z, r * 2 + 10, 14, dark);
    rim(x, y, z + 8, r + 3, r + 3, brass);
    rim(x, y, z + 9, r * 0.83, r * 0.83, patina);
    const axis = new T.Group();
    axis.position.set(x, -y, z + 9);
    root.add(axis);
    const blade = ironwork(axis, 5000);
    for (let i = 0; i < 10; i++) {
      const a = i * 0.2 * PI;
      blade.ball(
        r * 0.45 * cos(a),
        -r * 0.45 * sin(a),
        0,
        r * 0.95,
        r * 0.24,
        4,
        0x62716c,
        a + 0.4,
      );
    }
    blade.finish();
    pin(x, y, z + 11, r * 0.49, 9, iron);
    pin(x, y, z + 17, r * 0.23, 6, brass);
    for (let a = -2; a <= 2; a++)
      tube(
        x - r * 0.87,
        y + r * 0.24 * a,
        x + r * 0.87,
        y + r * 0.24 * a,
        z + 20,
        2,
        dark,
      );
    animate.push((t) => (axis.rotation.z = t * speed));
  }
  function trunk(x, y, u, r, d, z, c) {
    const s = Math.sign(u - x),
      run = Math.abs(u - x);
    tube(x, y, x, y - d + r, z, 15, c);
    arc(
      x + s * r,
      y - d + r,
      r,
      r,
      z,
      15,
      c,
      s > 0 ? PI / 2 : 0,
      s > 0 ? PI : PI / 2,
      false,
      12,
    );
    tube(x + s * r, y - d, u, y - d, z, 15, c);
    for (let i = 0; i < run - r - 32; i += 95) {
      tube(u - s * i, y - d, u - s * (i + 13), y - d, z, 21, dark);
      tube(u - s * (i + 2), y - d, u - s * (i + 4), y - d, z, 22, brass);
    }
  }
  function cylinders(x, y, z, k) {
    for (let i = 0; i < k; i++) {
      const a = x + i * 22,
        b = y - 32 - (i % 2) * 4;
      post(a, b, z, 19, 58, i % 2 ? orange : patina);
      ball(a, b - 29, z, 19, 15, 19, i % 2 ? orange : patina);
      post(a, b - 37, z, 6, 7, brass);
      for (const d of [-17, 15, 26]) post(a, b + d, z, 21, 5, iron);
      box(a, b, z + 9, 8, 13, 2, trim);
    }
    box(x + (k - 1) * 11, y - 35, z + 12, k * 22, 5, 4, dark);
  }
  function winch(x, top, base, offset) {
    tube(x, top, x, base, -112, 5, brass);
    tube(x + 13, top, x + 13, base, -112, 4, iron);
    const cable = new T.Group();
    root.add(cable);
    const load = ironwork(cable);
    load.box(0, 0, 0, 58, 42, 38, orange);
    load.box(0, 0, 20, 47, 29, 6, iron);
    load.rim(0, 0, 24, 11, 11, brass);
    for (const d of [-1, 1]) {
      load.tube(d * 24, -17, 0, -49, 0, 3, brass);
      load.box(d * 26, 0, 20, 6, 44, 8, dark);
    }
    load.tube(0, -49, 0, -395, 0, 4, dark);
    load.pin(0, -49, 0, 16, 11, brass);
    load.finish();
    animate.push((t) => {
      cable.position.set(
        x + 6,
        -(base - 25 - 57 * (1 + sin(t * 0.72 + offset))),
        -94,
      );
      cable.rotation.z = 0.025 * sin(t * 1.7);
    });
  }
  // A continuous maintenance tunnel under the pressure floor.
  box(2340, 944, -249, 5200, 486, 65, black);
  for (let j = 0; j < 10; j++) {
    const x = 234 + j * 468;
    mural(
      root,
      3,
      x,
      897,
      -200,
      474,
      305,
      j % 2 ? 0xa29889 : 0x7d939a,
      j % 2 === 0,
    );
    if (j === 4 || j === 5) turbine(x, 882, 86, -161, j === 4 ? 1.12 : -1.55);
    column(x + 234, j < 3 || j > 5 ? 856 : j === 4 ? 752 : 737, 1025, 36, -116);
    light(
      x - 42,
      j === 4 || j === 5 ? 785 : 886,
      -101,
      j % 2 ? warm : cold,
      36,
      132,
      0.15,
    );
    cylinders(x + 86, 1005, -87, 2);
  }
  for (let k = 0; k < 3; k++) {
    const y = 982 - k * 12;
    tube(0, y, 4680, y, -96, 11, k === 1 ? brass : iron);
    for (let i = 0; i < 38; i++)
      tube(i * 126, y, i * 126 + 9, y, -96, 15, patina);
  }
  // Observatory. The ellipse is ringed with six nested structural profiles.
  vault(2340, 549, 414, 218, 588, 252);
  for (const s of [-1, 1]) {
    const X = (x) => (s < 0 ? x : 4680 - x);
    const side = s > 0;
    // Frame the service wall joints with inset expansion seals.
    for (const [a, b, u] of [
      [0, 342, 1324],
      [0, 502, 510],
      [1008, 337, 1316],
      [1230, 195, 1930],
      [1363, 485, 1707],
      [1561, 504, 1882],
      [0, 228, 728],
      [0, 881, 1025],
    ]) {
      bar(X(a), b, X(u), b, -145, 24, 14, dark);
      tube(X(a), b + 9, X(u), b + 9, -136, 7, patina);
      tube(X(a), b + 1, X(u), b + 1, -134, 3, brass);
    }
    for (const [a, b, u] of [
      [982, 342, 660],
      [1313, 181, 505],
      [1865, 107, 515],
      [1573, 480, 859],
      [808, 490, 897],
      [515, 224, 504],
    ]) {
      tube(X(a), b, X(a), u, -135, 24, iron);
      tube(X(a + 12), b, X(a + 12), u, -123, 7, brass);
    }
    // Gate, loading bay and vertical access well.
    mural(
      root,
      2,
      X(225),
      685,
      -152,
      508,
      331,
      side ? 0x92b5c5 : 0xb8a293,
      side,
    );
    mural(root, 3, X(620), 697, -163, 376, 412, 0x79928f, !side);
    mural(root, 3, X(916), 765, -169, 325, 478, 0x6a9191, side);
    mural(
      root,
      side ? 3 : 1,
      X(1320),
      674,
      -144,
      622,
      411,
      side ? 0xbfa780 : 0xc2cec9,
      side,
    );
    mural(root, side ? 1 : 2, X(1719), 658, -158, 372, 330, 0x859591, side);
    column(X(461), 437, 853, 69);
    column(X(778), 335, 1000, 49);
    column(X(1037), 307, 997, 49);
    column(X(1582), 305, 845, 63);
    column(X(1868), 302, 748, 47);
    for (let i = 0; i < 3; i++) {
      trunk(
        X(413 - i * 17),
        840,
        X(23),
        42 + i * 19,
        302 - i * 21,
        -102 - i,
        i === 1 ? brass : iron,
      );
      trunk(
        X(1612 + i * 17),
        820,
        X(1951),
        45 + i * 16,
        374 - i * 19,
        -146,
        i === 1 ? brass : patina,
      );
    }
    winch(X(890), 261, 858, s * 2);
    // Raised flanges, bolts, copper toe rails and low service lamps.
    for (let i = 0; i < 2; i++) {
      const x = X(225),
        r = 158 + i * 13;
      arc(
        x,
        676,
        r,
        r,
        -133,
        7,
        i ? iron : brass,
        -0.1,
        Math.PI + 0.1,
        false,
        44,
      );
      tube(x - r, 676, x - r, 829, -133, 8, i ? iron : brass);
      tube(x + r, 676, x + r, 829, -133, 8, i ? iron : brass);
    }
    for (let i = 0; i < 19; i++) {
      const a = (i * PI) / 18;
      pin(X(225) + 164 * cos(a), 676 - 164 * sin(a), -124, 7, 8, brass);
    }
    for (const [a, b, y] of [
      [14, 452, 824],
      [1012, 1582, 824],
      [1834, 2067, 705],
    ]) {
      tube(X(a), y, X(b), y, -86, 16, dark);
      tube(X(a), y - 6, X(b), y - 6, -77, 4, brass);
      for (let j = a + 36; j < b; j += 94) {
        glow(X(j), y - 6, -73, 34, 2, 2, warm);
        halo(root, X(j), -y + 5, -72, 117, 29, warm, 0.53);
      }
    }
    // Rounded stiffeners join cantilevers to their supporting columns.
    for (const [x, y, w, h] of [
      [780, 649, -192, 175],
      [462, 471, 224, 205],
      [1037, 302, -131, 160],
      [1571, 493, 103, 135],
      [2054, 693, -221, 236],
    ]) {
      const c = X(x),
        u = c + w * s;
      const fn = (f) => [
        c + (u - c) * (1 - cos(f * PI * 0.5)),
        y + 37 + h * (1 - sin(f * PI * 0.5)),
      ];
      path(fn, 15, -97, 22, iron);
      path(fn, 15, -88, 5, brass);
    }
    plate(
      X(239),
      570,
      162,
      side ? "ШЛЮЗ  02" : "ШЛЮЗ  01",
      "Т А Л А С С А",
      side ? "#73f8ff" : "#ffcf79",
    );
    plate(
      X(1438),
      581,
      113,
      side ? "НАСОСНАЯ" : "БАТИСКАФ",
      "О Т С Е К    0" + (side ? "4" : "3"),
    );
    plate(X(1766), 536, 100, side ? "← ЦЕНТР" : "ЦЕНТР →", null, "#7bead4");
    signs.paint(X(897), 674, 44, 111, 28, "↓  ТОННЕЛЬ", null, "#ffc065", true);
    light(X(246), 549, -93, side ? cold : warm, 63, 290, 0.12 * s);
    light(X(603), 556, -98, cold, 36, 276, -0.16 * s);
    light(X(1353), 557, -101, side ? warm : 0xd9fcff, 54, 270, -0.16 * s);
    light(X(1760), 487, -84, warm, 49, 264, 0.22 * s);
    cylinders(X(495), 831, -76, 3);
    cylinders(X(1460), 836, -78, 3);
    cylinders(X(1892), 712, -82, 4);
    if (side) turbine(X(1302), 689, 83, -115, -1.06);
    else turbine(X(1530), 677, 36, -112, 2.4);
    // Upper laboratories are connected by a sloped passenger passage.
    for (let i = 0; i < 4; i++) {
      const a = 248 + 500 * i;
      mural(
        root,
        i % 2 === 0 ? 3 : 2,
        X(a),
        211,
        -174,
        534,
        370,
        i % 2 ? 0x648386 : 0xa08568,
        side,
      );
      if (i !== 3)
        column(X(a + 250), 32, i === 0 ? 484 : i === 1 ? 661 : 502, 41, -138);
    }
    mural(root, 3, X(249), 422, -158, 526, 266, 0x839caa, side);
    mural(root, 3, X(902), 475, -184, 845, 350, 0x767d82, !side);
    mural(root, 2, X(1587), 360, -169, 536, 344, 0x8e9692, side);
    column(X(667), 302, 850, 48);
    column(X(1382), 221, 502, 37, -124);
    turbine(X(211), 406, 53, -112, 0.92);
    turbine(X(1153), 407, 74, -137, -1.76);
    light(X(277), 315, -85, warm, 42, 176);
    light(X(884), 383, -101, cold, 52, 224);
    light(X(1564), 271, -92, warm, 42, 239);
    cylinders(X(80), 478, -78, 3);
    // Close off the crown of the observatory with a separate overhead passage.
    mural(root, 3, X(2110), 161, -161, 520, 325, 0x69828a, side);
    column(X(1966), 0, 462, 48);
    for (const [u, v] of [
      [1871, 405],
      [2118, 317],
      [2330, 311],
    ]) {
      tube(X(u - 100), v, X(u + 100), v, -119, 19, iron);
      tube(X(u - 97), v - 4, X(u + 97), v - 4, -105, 4, brass);
    }
    light(X(2146), 82, -116, cold, 38, 254);
    for (let j = 0; j < 3; j++) {
      const a = X(2024 + 36 * j);
      path(
        (t) => [a - s * t * 276, 229 + 45 * j + 78 * sin(PI * t)],
        22,
        -119,
        4 + j,
        dark,
      );
    }
    column(X(2054), 705, 1002, 63, -128);
    light(X(2045), 451, -98, 0xff9638, 33, 258, -0.4 * s);
    light(X(2220), 383, -96, cold, 41, 302, -0.23 * s);
    tube(X(1832), 657, X(2187), 657, -62, 5, brass);
    tube(X(1832), 676, X(2187), 676, -62, 3, iron);
    for (let j = 0; j < 7; j++) post(X(1832 + j * 58), 682, -62, 5, 55, iron);
  }
  // The pressure ring follows the point's owner even with the HUD hidden.
  const markers = [];
  for (const a of [-1, 1]) {
    const lamp = halo(root, 2340 + a * 270, -668, -38, 230, 92, cold, 0.55);
    markers.push(lamp);
    for (let i = 0; i < 5; i++) {
      const lens = halo(
        root,
        2340 + a * (234 + i * 21),
        -673,
        -34,
        29,
        25,
        cold,
        0.95,
      );
      markers.push(lens);
      pin(2340 + a * (234 + i * 21), 673, -56, 11, 6, dark);
    }
  }
  animate.push((t, state) => {
    const owner = state.control?.points[2]?.owner;
    markers.forEach((lamp, i) => {
      lamp.material.color.set(
        owner === 1 ? 0xff3e1a : owner === 0 ? 0x23edff : 0xffae38,
      );
      lamp.material.opacity = 0.58 + 0.33 * cos(t * 4 - (i % 6));
    });
  });
  // Condensation vents cycle in sequence. Particles drift along the back of the deck.
  const vapor = new T.InstancedMesh(
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({
      map: spark,
      color: 0x9ccccb,
      transparent: true,
      depthWrite: false,
      opacity: 0.26,
      blending: T.AdditiveBlending,
    }),
    144,
  );
  vapor.frustumCulled = false;
  root.add(vapor);
  const m = new T.Object3D();
  const sources = [
    [585, 820],
    [1153, 817],
    [1837, 690],
    [2690, 690],
    [3318, 817],
    [4076, 820],
    [2113, 989],
    [2566, 989],
  ];
  for (const [x, y] of sources) {
    post(x, y - 7, -62, 19, 33, iron);
    post(x, y - 25, -62, 24, 7, brass);
  }
  animate.push((t) => {
    let n = 0;
    for (const [i, [x, y]] of sources.entries())
      for (let j = 0; j < 18; j++) {
        const f = (t * 0.74 + j / 18) % 1;
        const pulse = Math.max(0, cos((t - f * 1.35) * 1.41 + i * 3.1)) ** 2;
        const r = (17 + 88 * f) * (1 - f * f) * pulse;
        if (r < 0.1) continue;
        m.position.set(
          x + f * (16 * sin(t * 2 + j * 9) + 28 * cos(t * 0.72)),
          -y + 18 + 116 * f,
          -49,
        );
        m.rotation.z = t * 0.53 + j;
        m.scale.set(r, r * 1.35, 1);
        m.updateMatrix();
        vapor.setMatrixAt(n++, m.matrix);
      }
    vapor.count = n;
    vapor.instanceMatrix.needsUpdate = true;
  });
  for (const floor of level.floors) deck(p, floor);
  for (let j = 0; j < 2; j++)
    signs.paint(
      1287 + 2106 * j,
      919,
      45,
      73,
      20,
      "↓ C / S",
      null,
      "#ffca65",
      true,
    );
  signs.paint(
    2340,
    724,
    46,
    158,
    38,
    "ТАЛАССА",
    "Г Л У Б И Н А   6 4 0   М",
    "#ffde92",
    true,
  );
  p.finish();
  signs.finish();
  return (t, menu, state) => {
    swim(t, state);
    for (const action of animate) action(t, state);
  };
}

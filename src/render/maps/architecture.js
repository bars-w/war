import * as T from "three";
import { halo } from "../engine/finish.js";

// Stencils are rendered as one atlas. Their depth puts paint on the panel
// or behind the walking plane, independent of the HUD language and zoom.
export function fittings({ bay, part, panel, pipe, beam, cable, level }) {
  const mill = level.id === "mill",
    night = 0x141d25,
    steel = 0x485561,
    trim = 0x8795a1;
  const accent = mill ? 0xff822c : 0x61e5ff,
    orange = 0xffab3d;
  const atlas = document.createElement("canvas");
  atlas.width = 2048;
  atlas.height = 1024;
  const g = atlas.getContext("2d"),
    pos = [],
    uv = [];
  let n = 0;
  function paint(x, y, z, w, h, top, sub, color = "#d7efff", plate = false) {
    const left = (n % 4) * 512,
      up = Math.floor(n / 4) * 128;
    n++;
    g.save();
    g.translate(left, up);
    if (plate) {
      g.fillStyle = "#101920";
      g.fillRect(0, 0, 512, 128);
      g.fillStyle = color;
      g.fillRect(0, 0, 9, 128);
      g.fillRect(503, 0, 9, 128);
    }
    g.textAlign = "center";
    g.fillStyle = color;
    g.font = "900 " + (sub ? 73 : 98) + "px Arial";
    g.fillText(top, 256, sub ? 76 : 99, 475);
    if (sub) {
      g.font = "bold 29px Arial";
      g.fillText(sub, 256, 115, 465);
    }
    if (!plate) {
      g.globalCompositeOperation = "destination-out";
      for (let i = 0; i < 470; i++)
        g.fillRect((i * 71) % 512, (i * 8971) % 128, (i % 11) + 1, 2);
    }
    g.restore();
    for (const [s, t] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
      [1, 1],
      [0, 1],
    ]) {
      pos.push(x + (s - 0.5) * w, -y + (t - 0.5) * h, z);
      uv.push((left + 1 + s * 510) / 2048, 1 - (up + 1 + (1 - t) * 126) / 1024);
    }
  }
  function finish() {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    const map = new T.CanvasTexture(atlas);
    map.colorSpace = T.SRGBColorSpace;
    bay.add(
      new T.Mesh(
        geo,
        new T.MeshBasicMaterial({
          map,
          transparent: true,
          opacity: 0.91,
          depthWrite: false,
        }),
      ),
    );
  }
  function stripes(x, y, z, w, color = orange) {
    part(x, y, z, w, 8, 2, 0x151619);
    for (let i = -w / 2 + 6; i < w / 2 - 2; i += 10)
      part(x + i, y, z + 1.4, 5.3, 8.5, 1.3, color, -0.53);
  }
  function crate(x, y, z, w, h, live) {
    const color = live ? 0xb37634 : 0x172b3b;
    part(x, y, z - 26, w, h, 52, night);
    panel(x, y, z + 1, w - 5, h - 5, 2, live ? 0xd89b67 : 0x516272, 0, true);
    const length = Math.hypot(w - 10, h - 10);
    for (const s of [-1, 1]) {
      part(x, y + (s * (h - 3)) / 2, z + 2, w, 3, 4, color);
      part(x + (s * (w - 5)) / 2, y, z + 2, 5, h, 5, color);
      part(
        x,
        y,
        z + 2.6,
        length,
        3.8,
        2.4,
        color,
        s * Math.atan2(h - 10, w - 10),
      );
      for (const j of [-1, 1])
        part(
          x + s * (w * 0.5 - 5),
          y + j * (h * 0.5 - 4),
          z + 4.4,
          9,
          6,
          2,
          trim,
        );
    }
    part(x, y, z + 5, 16, 10, 3, steel);
    part(x, y, z + 7, 10, 2, 2, live ? 0xffba57 : 0x468391, 0, true);
    if (live) stripes(x, y - h / 2 + 4, z + 5, w * 0.58);
  }
  // The projected concrete core, metal frame and seal below it end at the
  // collision boundary. Only items in the distant layer are decorative.
  function cladding(x, y, end, h, kind) {
    const w = end - x,
      c = (end + x) / 2,
      vent = kind === "vent";
    if (kind === "cargo") {
      crate(c, y + h / 2, 31, w, h, true);
      return;
    }
    part(c, y + h / 2, -25, w, h, 113, night);
    const count = Math.ceil(w / 100),
      width = w / count,
      rows = Math.ceil(h / 191),
      rh = h / rows;
    for (let i = 0; i < count; i++) {
      const a = x + (i + 0.5) * width;
      for (let j = 0; j < rows; j++) {
        const b = y + (j + 0.5) * rh;
        panel(
          a,
          b,
          32,
          width - 3,
          rh - 3,
          vent ? 1 : (i + j + 3) % 4,
          mill ? 0xbd9280 : 0x8ba9bf,
          0,
          rh < width,
        );
        part(a - width / 2 + 2, b, 33, 3, rh, 5, steel);
        if (rh > 49) {
          part(a, b - rh / 2 + 6, 34, width - 5, 9, 6, night);
          part(a, b - rh / 2 + 5, 38, width - 7, 1.5, 2, steel);
          for (const s of [-1, 1]) {
            part(a + s * (width * 0.5 - 6), b, 35, 3.6, rh - 24, 4, steel);
            part(
              a + s * (width * 0.5 - 6),
              b - rh * 0.22,
              37,
              2,
              rh * 0.24,
              1,
              vent ? orange : accent,
              0,
              true,
            );
          }
        }
      }
    }
    if (vent) {
      for (let i = 0; i < 6; i++)
        part(c, y + 18 + i * 5, 36, w * 0.68, 2.75, 4, steel);
      stripes(c, y + h - 9, 38, w - 6);
      paint(c, y + h - 34, 40, w - 14, 22, "↓ C / S", null, "#ffca65", true);
      part(c, y + h - 1.6, -14, w * 0.75, 2, 87, 0xffac43, 0, true);
      halo(bay, c, y + h - 1, 31, w * 1.7, 30, 0xff8a28, 0.83);
      halo(bay, c, 970, -52, w * 2, 90, 0xff8430, 0.46);
    } else if (kind === "wall" || kind === "roof") {
      part(c, y + h - 4, 34, w, 8, 6, steel);
      if (w > 66) stripes(c, y + h - 5, 36, Math.min(w - 8, 180));
    } else if (kind === "base" && h > 130) {
      paint(
        c,
        y + h * 0.45,
        39,
        Math.min(w * 0.8, 154),
        60,
        mill ? "12" : "07",
        "S E C T O R",
        "#96abb3",
      );
    }
  }
  function rooms() {
    // Armoured lift doors, service bays and disused cargo stacked behind spawn.
    for (const s of [1, -1]) {
      const sx = (x) => (s > 0 ? x : 2600 - x),
        deck = level.spawns[0][1],
        x = sx(125);
      part(x, deck - 92, -90, 184, 199, 24, night);
      for (const d of [-1, 1]) {
        panel(
          x + d * 37,
          deck - 80,
          -77,
          73,
          170,
          3,
          mill ? 0xb2846e : 0x7295a8,
        );
        part(x + d * 75, deck - 80, -64, 10, 166, 19, steel);
        part(x + d * 77, deck - 109, -53, 2, 68, 4, accent, 0, true);
        part(x + d * 39, deck - 48, -74, 70, 7, 3, night);
        part(x + d * 39, deck - 41, -74, 70, 3, 3, steel);
      }
      part(x, deck - 166, -57, 194, 16, 34, night);
      stripes(x, deck - 158, -43, 159);
      part(x, deck - 152, -54, 74, 3, 12, accent, 0, true);
      beam(x, deck - 149, -40, accent, 0.71);
      paint(
        x,
        deck - 106,
        -52,
        106,
        58,
        (s === 1 ? "L" : "R") + "–" + level.code,
        "Л И Ф Т",
        mill ? "#ffb169" : "#c3eeff",
      );
      for (const [dx, dy, w, h] of [
        [241, 24, 64, 48],
        [305, 24, 60, 48],
        [276, 69, 57, 42],
      ])
        crate(sx(dx), deck - dy, -47, w, h, false);
      const lip = level.shafts[0][0];
      const sy = mill ? 708 : 626;
      for (const dx of [-41, 41])
        part(sx(lip - 80) + dx, sy / 2, -81, 2.4, sy, 3, steel);
      part(sx(lip - 80), sy, -76, 126, 37, 12, night);
      part(sx(lip - 80), sy - 16, -68, 122, 2, 4, steel);
      paint(
        sx(lip - 80),
        sy,
        -66,
        118,
        29,
        mill ? "↓  01" : "↓  02",
        null,
        mill ? "#ffc470" : "#96dbf4",
        true,
      );
      // Brace the shorter landings in the shafts, well behind the collision plane.
      for (const [x0, yy] of mill
        ? [
            [816, 876],
            [1023, 509],
          ]
        : [
            [870, 513],
            [650, 483],
            [1110, 577],
          ]) {
        for (const d of [-1, 1]) {
          part(sx(x0) + d * 30, yy + 22, -80, 86, 6, 12, steel, d * 0.71);
          part(sx(x0) + d * 30, yy + 22, -73, 80, 2.3, 1, night, d * 0.71);
        }
        part(sx(x0), yy + 47, -79, 32, 14, 24, steel);
        part(sx(x0), yy + 47, -66, 18, 3, 1, accent, 0, true);
      }
      // Hanging service lines attach the balconies to the roof.
      for (const [x0, yy] of mill
        ? [
            [390, 320],
            [854, 320],
            [1020, 462],
          ]
        : [
            [280, 579],
            [450, 579],
            [817, 168],
            [930, 465],
            [1120, 332],
          ]) {
        const x = sx(x0);
        for (const off of [-3, 3])
          part(x + off, yy / 2, -85, 2.5, yy, 2.5, night);
        part(x, yy - 12, -85, 12, 30, 10, steel);
        part(x, yy - 21, -79, 11, 3, 2, orange, 0, true);
      }
    }
    if (!mill) {
      // Crane and winch over the fan, with two drums and a braced tool cradle.
      for (const d of [-1, 1]) {
        const x = 1300 + d * 148;
        part(x, 258, -214, 22, 488, 27, night);
        panel(x, 256, -198, 17, 456, 3, 0x89887e);
        part(x, 483, -183, 57, 74, 38, steel);
        stripes(x, 511, -159, 57);
        part(x, 535, -187, 6, 42, 6, night);
        part(x, 551, -182, 18, 16, 22, 0xbb6824);
        halo(bay, x, 492, -148, 85, 134, 0xff8d42, 0.41);
      }
      cable(1152, 481, 1448, 0, 60, -201, 2.7);
      // Recessed plinth at the fan base. Keep the centre clear for the B marker.
      part(1300, 972, -120, 435, 62, 42, night);
      for (const d of [-1, 1]) {
        part(1300 + d * 178, 947, -88, 57, 3, 12, accent, 0, true);
        halo(bay, 1300 + d * 178, 947, -78, 128, 63, accent, 0.55);
      }
    }
  }
  return { rooms, cladding, finish, paint, stripes };
}

import { blue, red, gold, white, ink } from '../../data/data';
import type { HudBadgeZone, HudPaint, HudPen, HudProgressZone, HudText } from './hud.types';
const { sin } = Math;

export function primitives(g: CanvasRenderingContext2D, t: number): HudPen {
  function box(x: number, y: number, w: number, h: number, f: HudPaint): void {
    g.fillStyle = f;
    g.fillRect(x, y, w, h);
  }
  function line(x: number, y: number, X: number, Y: number, f: HudPaint, w = 2): void {
    g.strokeStyle = f;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(X, Y);
    g.stroke();
  }
  function dot(x: number, y: number, r: number, f: HudPaint): void {
    g.fillStyle = f;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fill();
  }
  function txt(
    s: HudText,
    x: number,
    y: number,
    n: number,
    f: HudPaint = 'white',
    align: CanvasTextAlign = 'center',
    maxWidth = 1280,
  ): void {
    g.textAlign = align;
    g.font = 'bold ' + n + 'px Arial';
    g.fillStyle = f;
    g.fillText(String(s), x, y, maxWidth);
  }
  function poly(f: HudPaint, ...v: number[]): void {
    g.fillStyle = f;
    g.beginPath();
    for (let i = 0; i < v.length; i += 2) {
      const x = v[i];
      const y = v[i + 1];
      if (x === undefined || y === undefined) break;
      g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
  }
  function panel(x: number, y: number, w: number, h: number): void {
    const shade = g.createLinearGradient(x, y, x + w, y + h);
    shade.addColorStop(0, '#04101bec');
    shade.addColorStop(0.71, '#03101ce3');
    shade.addColorStop(1, '#11202bca');
    poly(shade, x, y, x + w, y, x + w, y + h - 11, x + w - 11, y + h, x, y + h);
    box(x, y, w, 1, '#bae7ff52');
    line(x + w - 11, y + h, x + w, y + h - 11, '#bee0ec64', 1);
  }
  const tint = (r: number | undefined): string =>
    r === 0 ? blue : r === 1 ? red : r === 2 ? '#63f398' : gold;
  function badge(z: HudBadgeZone, x: number, y: number, r: number): void {
    const color = z.contested && sin(t * 9) > 0 ? white : tint(z.owner);
    const diamond = (size: number, f: HudPaint): void =>
      poly(f, x, y - size, x + size, y, x, y + size, x - size, y);
    diamond(r + 2, '#020b14e8');
    diamond(r, color);
    if (r > 12) diamond(r - 2, '#061323ee');
    txt(z.id, x, y + (r > 12 ? 5 : 3.6), r > 12 ? 15 : 10, r > 12 ? color : ink);
  }
  function progress(z: HudProgressZone, x: number, y: number, width: number): void {
    box(x - width / 2 - 2, y - 2, width + 4, 8, ink);
    box(x - width / 2, y, width, 4, '#3d5264');
    if (z.contested) {
      for (let i = 0; i < 8; i++)
        box(x - width / 2 + (i * width) / 8, y, width / 8 - 1, 4, i % 2 ? red : blue);
    } else {
      const ratio = z.taking !== -1 ? z.progress : z.owner === -1 ? 0 : 1;
      box(x - width / 2, y, width * ratio, 4, tint(z.taking === -1 ? z.owner : z.taking));
    }
  }

  return { box, line, dot, txt, poly, panel, tint, badge, progress };
}

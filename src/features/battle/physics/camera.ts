import { cl, W as defaultWidth, H } from '../../../data/data';
import type { Positioned, View } from '../match/model';

export interface CameraTarget extends Positioned {
  v?: number;
  level?: { readonly width?: number } | null;
}

export function follow(view: View, p: CameraTarget, dt: number, mx: number, my: number, zoom?: number): void {
  const W = p.level?.width ?? defaultWidth;
  const target = cl(zoom ?? 1.83, 1, 2.65),
    scale = view.zoom;
  view.zoom += (target - scale) * (1 - Math.exp(-7 * dt));
  const w = 1280 / view.zoom,
    h = 720 / view.zoom;
  const lead = ((cl(mx, 0, 1280) - 640) * 0.31) / view.zoom,
    offset = ((cl(my, 0, 720) - 360) * 0.23) / view.zoom;
  // Lead an ascent enough to keep the head and team marker below the score.
  // Limit the lead at high zoom so the take-off platform stays in frame.
  const rise = cl(-(p.v ?? 0) * 0.083, 0, 94 / view.zoom);
  const dx = cl(p.x - w / 2 + lead, 0, W - w),
    dy = cl(p.y - h * 0.575 + offset - rise, 0, H - h);
  view.X = cl(view.X + (dx - view.X) * (1 - Math.exp(-11 * dt)), 0, W - w);
  view.Y = cl(view.Y + (dy - view.Y) * (1 - Math.exp(-12 * dt)), 0, H - h);
}

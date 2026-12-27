/** Paint values accepted by CanvasRenderingContext2D fillStyle/strokeStyle. */
export type HudPaint = string | CanvasGradient | CanvasPattern;

/** Text accepted by HUD primitives; canvas stringifies numeric labels. */
export type HudText = string | number;

/** Zone fields read by the pulsing control-point badge. */
export interface HudBadgeZone {
  readonly id: HudText;
  readonly owner: number;
  readonly contested?: boolean;
}

/** Zone fields read by the capture progress bar. */
export interface HudProgressZone {
  readonly contested: boolean;
  readonly taking: number;
  readonly progress: number;
  readonly owner: number;
}

/** Drawing helpers bound to a canvas context and the HUD animation clock. */
export interface HudPen {
  box: (x: number, y: number, w: number, h: number, f: HudPaint) => void;
  line: (x: number, y: number, X: number, Y: number, f: HudPaint, w?: number) => void;
  dot: (x: number, y: number, r: number, f: HudPaint) => void;
  txt: (
    s: HudText,
    x: number,
    y: number,
    n: number,
    f?: HudPaint,
    align?: CanvasTextAlign,
    maxWidth?: number,
  ) => void;
  poly: (f: HudPaint, ...v: number[]) => void;
  panel: (x: number, y: number, w: number, h: number) => void;
  tint: (r: number | undefined) => string;
  badge: (z: HudBadgeZone, x: number, y: number, r: number) => void;
  progress: (z: HudProgressZone, x: number, y: number, width: number) => void;
}

/** Pointer and overlay flags supplied by the input layer; AimFrame is structurally compatible. */
export interface HudAim {
  mx: number;
  my: number;
  scoreboard?: boolean;
  map?: boolean;
  hidden?: boolean;
}

/** Overlay flags after trial mode forces the map open and closes the scoreboard. */
export interface HudOverlayView {
  mx: number;
  my: number;
  map: boolean | undefined;
  scoreboard: boolean | undefined;
}

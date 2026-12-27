import type { WebGLRenderer } from 'three';

type ViewportRenderer = Pick<WebGLRenderer, 'setSize'>;
type QualityUpdater = (menu: boolean, now: number) => void;

// Adapt only the 3-D viewport. Aim, HUD and the 180 Hz simulation are independent.
export function quality(renderer: ViewportRenderer, software: boolean, maxWidth: number): QualityUpdater {
  const control = document.getElementById('quality') as HTMLSelectElement | null;
  let width = maxWidth,
    sample = 0,
    frames = 0,
    lowFrames = 0,
    fastFrames = 0,
    previous = 0;
  let choice = control?.value ?? 'high',
    autoWidth = maxWidth;
  if (control)
    control.onchange = () => {
      choice = control.value;
      autoWidth = maxWidth;
      previous = frames = sample = lowFrames = fastFrames = 0;
      control.blur();
    };
  return (menu: boolean, now: number) => {
    const dt = now - previous;
    previous = now;
    if (!menu && choice === 'auto' && dt > 0 && dt < 0.5) {
      sample += dt;
      frames++;
      if (sample >= 1.2) {
        const fps = frames / sample;
        lowFrames = fps < 38 ? lowFrames + 1 : 0;
        fastFrames = fps > 57 ? fastFrames + 1 : 0;
        if (lowFrames >= 2) {
          autoWidth = Math.max(software ? 800 : 1024, autoWidth - 256);
          lowFrames = 0;
        }
        if (fastFrames >= 6) {
          autoWidth = Math.min(maxWidth, autoWidth + 128);
          fastFrames = 0;
        }
        frames = sample = 0;
      }
    }
    const target =
      choice === 'eco'
        ? software
          ? 800
          : 960
        : choice === 'high' || menu
          ? maxWidth
          : software
            ? Math.min(960, autoWidth)
            : autoWidth;
    if (target !== width) {
      renderer.setSize(target, (target * 9) / 16, false);
      width = target;
    }
  };
}

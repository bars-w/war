import type * as T from 'three';
import { strideRate } from '../../roster/motion';
import { showcase, firing } from './showcase';
import { loadout } from '../../../data/data';
import { model, rack } from '../../arsenal/arsenal';
import type { InspectionPose, StudioOptions } from '../../roster/view/types';
// Same skeletal solver in the hangar and in the match.
export function inspection() {
  const target = document.getElementById('turntable');
  if (!target) throw new Error('Turntable element is missing');
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('#poses button')];
  let smoothYaw = 0,
    relaxed = 1,
    startX: number | undefined,
    initial = 0,
    rotation = 0,
    action = 0,
    zero = 0,
    last = 0,
    distance = 0,
    framing = 0,
    shopping = false;
  const cameras = [...document.querySelectorAll<HTMLButtonElement>('#framing button')];
  const frame = (n: number): void => {
    framing = n;
    distance = 0;
    cameras.forEach((b, k) => {
      b.setAttribute('aria-pressed', String(n === k));
    });
  };
  cameras.forEach((b, k) => {
    b.onclick = () => {
      buttons[0]?.click();
      frame(k);
      rotation = 0;
    };
  });
  target.onpointerdown = (e) => {
    initial = rotation;
    startX = e.clientX;
    target.setPointerCapture(e.pointerId);
  };
  target.onpointermove = (e) => {
    if (target.hasPointerCapture(e.pointerId))
      rotation = initial + (e.clientX - (startX ?? e.clientX)) * 0.013;
  };
  target.ondblclick = () => {
    rotation = 0;
    frame(0);
  };
  target.onwheel = (e) => {
    e.preventDefault();
    distance = Math.min(90, Math.max(-10, distance + Math.sign(e.deltaY) * 12));
  };
  buttons.forEach((b, i) => {
    b.onclick = () => {
      action = i;
      frame(0);
      distance = 0;
      zero = last;
      buttons.forEach((el, k) => el.classList.toggle('on', i === k));
    };
  });
  const jumpLabelButton = buttons[4];
  const wallButton = buttons[5];
  const shootButton = buttons[2];
  const reloadButton = buttons[3];
  const idleButton = buttons[0];
  return function pose(h: number, time: number, camera: T.Camera, options: StudioOptions): InspectionPose {
    const w = rack(loadout(options))[(options.previewSlot ?? 1) - 1];
    if (w === undefined) throw new Error('Missing preview weapon slot: ' + String(options.previewSlot));
    if (buttons.length) {
      if (jumpLabelButton) jumpLabelButton.textContent = ['Крылья', 'Сальто', 'Рывок', 'Подъём'][h] ?? '';
      if (wallButton) wallButton.hidden = h !== 1;
      if (action === 5 && h !== 1) idleButton?.click();
      if (shootButton) shootButton.textContent = w === 9 ? 'Удар' : 'Стрельба';
      if (reloadButton) reloadButton.disabled = w === 9;
      if (w === 9 && action === 3) shootButton?.click();
    }
    const dt = time - last,
      alpha = !last || shopping !== !!options.shopping || dt < 0 || dt > 0.2 ? 1 : 1 - Math.exp(-dt * 11);
    shopping = !!options.shopping;
    last = time;
    const elapsed = time - zero;
    const run = action === 1,
      shoot = action === 2,
      reload = action === 3,
      jump = action === 4,
      hang = action === 5;
    const demo = jump || hang ? showcase(h, hang, elapsed) : null;
    const gun = model(options, w);
    const interval = gun.FireRate * (options.previewSlot === 1 ? (options.bonus?.interval ?? 1) : 1);
    const { aim, cycle } =
      shoot && w !== 9 ? firing(elapsed, interval, gun.ClipSize) : { aim: 0, cycle: Infinity };
    const rate = gun.ReloadTime * (options.reloadFactor || 1);
    let depth = options.center || shopping ? 118 : 99;
    let offset = options.center ? 0.052 : shopping ? -0.222 : -0.24;
    let center = Math.max(30, (options.center ? 43 : 45) - distance * 0.24);
    let yaw = options.center ? 0.14 : 0;
    if (framing === 1) {
      depth = 52;
      center = 55;
      if (options.center) offset = 0.015;
      yaw = 0;
    } else if (framing === 2) {
      depth = 178;
      center = 32;
      yaw = 0;
    } else if (demo) {
      depth = demo.depth;
      center = demo.center + (demo.lift ?? 0) * (h === 1 && !hang ? 0.87 : 0.66);
      offset = 0;
      yaw = demo.yaw;
    } else if (run) {
      depth = 174;
      center = 30;
      yaw = 0.49;
    } else if (shoot) {
      depth = w === 9 ? 173 : 166;
      center = 37;
      yaw = 0.32;
    } else if (reload) {
      depth = 123;
      yaw = 0;
    } else if (options.center && h === 0) {
      // Keep the folded tips between the roster and loadout panels.
      depth = w === 1 ? 145 : 138;
      center = Math.max(32, 40 - distance * 0.24);
      offset = 0.014;
    } else if (w === 1) depth = 145;
    else if (w === 6) depth = 110;
    depth += distance;
    if (shopping && framing !== 1 && w !== 4 && w !== 9)
      depth = Math.max(depth, w === 1 || w === 3 || w === 6 ? 157 : 133);
    const full = depth >= 145;
    const cam = camera.position;
    cam.x += (depth * offset - (framing === 1 ? 2 : 0) - cam.x) * alpha;
    cam.y += (center - cam.y) * alpha;
    cam.z += (depth - cam.z) * alpha;
    smoothYaw += (yaw - smoothYaw) * alpha;
    relaxed += (Number(action === 0) - relaxed) * alpha;
    // Centre both the takeoff point and the rail on the rotating plinth.
    const facing = rotation + smoothYaw + 0.5;
    const pose: InspectionPose = {
      i: 0,
      h,
      full,
      gun: w,
      models: options.models,
      gear: options.gear,
      slash: w === 9 && shoot ? Math.max(0, 0.35 - (elapsed % 1.1)) : 0,
      x: hang ? -25 * Math.sin(facing) : (demo?.x ?? 0),
      z: hang ? -25 * Math.cos(facing) : 0,
      y: demo?.y ?? 0,
      relaxed,
      aimDemo: aim,
      showcase: demo?.clip,
      showTime: demo?.t,
      shadowLift: demo?.lift,
      demoRail: hang,
      flip: demo?.flip ?? 0,
      reloadFactor: options.reloadFactor,
      face: 1,
      dead: 0,
      hit: 0,
      rotation: facing,
      ang: shoot ? -0.035 : run ? 0.18 : 0.34,
      phase: run ? elapsed * 120 * strideRate : 0,
      ground: demo?.ground ?? !demo?.lift,
      airTime: demo?.airTime ?? 0,
      u: run ? 120 : demo?.airTime ? 300 : 0,
      v: demo?.v ?? 0,
      jet: demo?.jet ?? false,
      reload: reload ? Math.max(0, rate - (elapsed % (rate + 0.63))) : 0,
      flash: cycle < 0.054 ? 0.06 - cycle : 0,
      recoil:
        cycle < 0.15 ? Math.max(0, ([5.3, 9, 8.5, 4.45, 5.75, 3.8, 9, 1.5, 4.2][w] ?? 0) - cycle * 65) : 0,
      switchTime: 0,
      wall: demo?.wall ?? false,
      crouch: 0,
      dash: demo?.dash ?? 0,
      land: demo?.land ?? 0,
      inv: 0,
      armor: 0,
    };
    return pose;
  };
}

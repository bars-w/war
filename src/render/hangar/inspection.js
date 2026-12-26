import { flipTime, ease } from "../../game/characters/motion.js";
import { loadout } from "../../data/data.js";
import { model, rack } from "../../game/equipment/arsenal.js";
// Same skeletal solver in the hangar and in the match.
export function inspection() {
  const target = document.getElementById("turntable"),
    buttons = [...document.querySelectorAll("#poses button")];
  let smoothYaw = 0,
    startX,
    initial = 0,
    rotation = 0,
    action = 0,
    zero = 0,
    last = 0,
    distance = 0,
    framing = 0,
    shopping = false;
  const cameras = [...document.querySelectorAll("#framing button")];
  const frame = (n) => {
    framing = n;
    distance = 0;
    cameras.forEach((b, k) => {
      b.setAttribute("aria-pressed", String(n === k));
    });
  };
  cameras.forEach(
    (b, k) =>
      (b.onclick = () => {
        buttons[0].click();
        frame(k);
        rotation = 0;
      }),
  );
  target.onpointerdown = (e) => {
    initial = rotation;
    startX = e.clientX;
    target.setPointerCapture(e.pointerId);
  };
  target.onpointermove = (e) => {
    if (target.hasPointerCapture(e.pointerId))
      rotation = initial + (e.clientX - startX) * 0.013;
  };
  target.ondblclick = () => {
    rotation = 0;
    frame(0);
  };
  target.onwheel = (e) => {
    e.preventDefault();
    distance = Math.min(90, Math.max(-10, distance + Math.sign(e.deltaY) * 12));
  };
  buttons.forEach(
    (b, i) =>
      (b.onclick = () => {
        action = i;
        frame(0);
        distance = 0;
        zero = last;
        buttons.forEach((el, k) => el.classList.toggle("on", i === k));
      }),
  );
  return function pose(h, time, camera, options) {
    const w = rack(loadout(options))[(options.previewSlot ?? 1) - 1];
    if (buttons.length) {
      buttons[4].textContent = ["Крылья", "Сальто", "Рывок", "Подъём"][h];
      if (buttons[5]) buttons[5].hidden = h !== 1;
      if (action === 5 && h !== 1) buttons[0].click();
      buttons[2].textContent = w === 9 ? "Удар" : "Стрельба";
      buttons[3].disabled = w === 9;
      if (w === 9 && action === 3) buttons[2].click();
    }
    const dt = time - last,
      alpha =
        !last || shopping !== !!options.shopping || dt < 0 || dt > 0.2
          ? 1
          : 1 - Math.exp(-dt * 20);
    shopping = !!options.shopping;
    last = time;
    const elapsed = time - zero;
    const run = action === 1,
      shoot = action === 2,
      reload = action === 3,
      jump = action === 4,
      hang = action === 5;
    const acrobat = jump && h === 1;
    const age = acrobat ? (elapsed * 0.66) % 2.06 : elapsed % 2.1,
      soar = jump && age < 1.38;
    const second = acrobat && age >= 0.48 && age < 1.38;
    let high = soar ? 16 * Math.sin((age * Math.PI) / 1.38) : 0;
    if (acrobat && soar)
      high = second
        ? 9 * (1 - (age - 0.48) / 0.9) +
          14 * Math.sin((Math.PI * (age - 0.48)) / 0.9)
        : 10 * Math.sin((age / 0.747) * Math.PI);
    if (hang) high = 5;
    const wings = h === 0 && jump;
    const gliding = (h === 3 || wings) && soar;
    const dash = h === 2 && soar;
    if (gliding)
      high =
        18 * (ease(0, 0.61, age) - ease(0.95, 1.38, age)) +
        0.43 * Math.sin(9 * age);
    const boost = dash ? ease(0.46, 0.79, age) - ease(1.05, 1.38, age) : 0;
    const lateral = dash
      ? 18 * (boost - 0.38 * ease(0, 0.45, age) * (1 - ease(0.48, 0.75, age)))
      : 0;
    let vel = soar ? -722 * Math.cos((age * Math.PI) / 1.38) : 0;
    if (second) vel = -720 * Math.cos(((age - 0.48) * Math.PI) / 0.9);
    if (gliding) vel = age < 0.59 ? -290 : age > 0.95 ? 420 : 0;
    const cycle =
      elapsed %
      (model(options, w).FireRate *
        (options.previewSlot === 1 ? (options.bonus?.interval ?? 1) : 1));
    const rate = model(options, w).ReloadTime * (options.reloadFactor || 1);
    const framingDepth =
      (framing === 1
        ? 52
        : framing === 2
          ? 178
          : hang
            ? 181
            : jump
              ? wings
                ? 222
                : 201
              : run
                ? 174
                : shoot
                  ? w === 9
                    ? 173
                    : 142
                  : reload
                    ? 123
                    : w === 1
                      ? 145
                      : w === 6
                        ? 110
                        : options.center || options.shopping
                          ? 118
                          : 99) + distance;
    const longGun = w !== 4 && w !== 9;
    const depth =
      shopping && framing !== 1 && longGun
        ? Math.max(framingDepth, w === 1 || w === 3 || w === 6 ? 157 : 133)
        : framingDepth;
    const full = depth >= 145 && !hang;
    const cam = camera.position;
    cam.x +=
      (-depth *
        (options.center
          ? hang
            ? -0.024
            : framing === 1
              ? -0.015
              : -0.052
          : options.shopping
            ? 0.222
            : 0.24) -
        (framing === 1 ? 2 : 0) -
        cam.x) *
      alpha;
    cam.y +=
      ((framing === 1
        ? 55
        : framing === 2
          ? 32
          : hang
            ? 36
            : jump
              ? wings
                ? 47
                : 40
              : run
                ? 30
                : shoot
                  ? 37
                  : Math.max(
                      30,
                      (options.center ? 43 : 45) - distance * 0.24,
                    )) -
        cam.y) *
      alpha;
    cam.z += (depth - cam.z) * alpha;
    // A three-quarter side view exposes the vectoring nozzles at lift-off.
    const yaw = hang
      ? 1.83
      : wings
        ? -0.45
        : acrobat || dash
          ? 0.45
          : gliding
            ? 0.86
            : 0;
    smoothYaw += (yaw - smoothYaw) * alpha;
    return {
      i: 0,
      h,
      full,
      gun: w,
      models: options.models,
      gear: options.gear,
      slash: w === 9 && shoot ? Math.max(0, 0.35 - (elapsed % 0.76)) : 0,
      x: lateral,
      y: -high,
      relaxed: action === 0,
      aimDemo: shoot,
      demoRail: hang,
      flip: second ? Math.max(0, flipTime - (age - 0.48)) : 0,
      flipDir: 1,
      launchX: 0,
      launchY: -9,
      reloadFactor: options.reloadFactor,
      face: 1,
      dead: 0,
      hit: 0,
      rotation:
        rotation +
        smoothYaw +
        (options.center && framing === 0 && action === 0 ? 0.14 : 0),
      ang: hang ? -0.09 : shoot ? -0.035 : run ? 0.18 : 0.34,
      phase: run ? elapsed * 17.1 : 0,
      ground: !soar && !hang,
      airTime: soar ? age : 0,
      u: gliding ? 0 : run || soar ? 300 : 0,
      v: vel,
      jet: soar && age < (gliding ? 0.95 : 0.82),
      reload: reload ? Math.max(0, rate - (elapsed % (rate + 0.63))) : 0,
      flash: w !== 9 && shoot && cycle < 0.054 ? 0.06 - cycle : 0,
      recoil:
        w !== 9 && shoot
          ? Math.max(
              0,
              [5.3, 9, 8.5, 4.45, 5.75, 3.8, 9, 1.5, 4.2][w] - cycle * 65,
            )
          : 0,
      switchTime: 0,
      wall: hang,
      crouch: 0,
      dash: dash && age > 0.53 && age < 0.78 ? 0.78 - age : 0,
      land: jump && age >= 1.38 ? Math.max(0, 1.62 - age) : 0,
      inv: 0,
      armor: 0,
    };
  };
}

import * as T from "three";
import { halo } from "../engine/finish.js";
export function turbines({ bay, part, panel, level }) {
  const reactor = level.id === "reactor",
    led = reactor ? 0x48ffd1 : 0xc895ff;
  const rotors = [];
  for (const x of [234, 780, 1300, 1820, 2366]) {
    const y = reactor ? (x === 1300 ? 475 : 570) : 630;
    const radius = x === 1300 ? 218 : 148;
    part(x, 530, -395, 432, 1260, 164, 0x18202d);
    for (let i = 0; i < 6; i++)
      panel(x, 30 + i * 214, -308, 410, 212, 1, 0x495065);
    for (const s of [-1, 1]) {
      part(x + s * 217, 483, -245, 33, 1330, 54, 0x253444);
      for (let j = 0; j < 7; j++)
        part(x + s * 217, j * 168, -208, 8, 124, 5, led, 0, true);
    }
    if (reactor) {
      for (const [r, w, color] of [
        [radius, 18, 0x61758a],
        [radius - 18, 5, led],
        [radius - 48, 6, 0x50687a],
        [radius * 0.35, 7, led],
      ]) {
        const m = new T.Mesh(
          new T.TorusGeometry(r, w, 8, 64),
          color === led
            ? new T.MeshBasicMaterial({ color })
            : new T.MeshStandardMaterial({ color, metalness: 0.6 }),
        );
        m.position.set(x, -y, -195);
        bay.add(m);
      }
      const wheel = new T.Group();
      wheel.position.set(x, -y, -217);
      bay.add(wheel);
      const vane = new T.BoxGeometry(radius * 0.43, 16, 20),
        paint = new T.MeshStandardMaterial({ color: 0x97aeb6 });
      for (let i = 0; i < 12; i++) {
        const blade = new T.Mesh(vane, paint),
          a = (i * Math.PI) / 6;
        blade.position.set(
          Math.cos(a) * radius * 0.62,
          Math.sin(a) * radius * 0.62,
          0,
        );
        blade.rotation.z = a + 0.23;
        wheel.add(blade);
      }
      halo(wheel, 0, 0, 34, 2 * radius, 2 * radius, led, 0.82);
      rotors.push(wheel);
    } else {
      for (let j = 0; j < 8; j++) {
        const yy = 30 + j * 136;
        part(x, yy, -187, 461, 18, 24, 0x4a4b70);
        part(x, yy, -169, 399, 4, 6, led, 0, true);
        part(x, yy + 71, -197, 440, 14, 28, 0x6a7283, j % 2 ? 0.33 : -0.33);
      }
      const car = new T.Group();
      bay.add(car);
      const light = new T.Mesh(
        new T.BoxGeometry(15, 86, 8),
        new T.MeshBasicMaterial({ color: led }),
      );
      car.add(light);
      halo(car, 0, 0, 8, 138, 260, led, 0.67);
      car.position.set(x, -y, -149);
      rotors.push(car);
    }
  }
  return (time) =>
    rotors.forEach((g, i) => {
      if (reactor) g.rotation.z = time * (i % 2 ? 0.38 : -0.25);
      else g.position.y = -((time * 172 + i * 329) % 1180);
    });
}

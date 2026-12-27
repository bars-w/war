import type { Group, Object3D } from 'three';
import { joint, kit } from './finish';

// The same 14-unit rail serves as the contact surface in the dock and on the turntable.
export function rail(parent: Object3D, x: number, y: number, length: number, preview = false): Group {
  const node = joint(parent, x, y, 0);
  const k = kit(node, preview);
  k.box(0, 0, -8, 12, length, 34, 0x263542);
  k.box(0, 0, 9, 10, length, 2, 0x18202c);
  for (let i = 0; i < length / 12 - 0.8; i++) {
    const yc = length * 0.5 - 6 - i * 12;
    k.box(0, yc, -3, 14, 11, 22, 0x526372);
    k.box(0, yc, 9, 10, 9, 2, 0x151e2a);
    k.box(0, yc, 10.2, 5, 1.5, 0.4, i % 4 ? '#267894' : '#9ce7ff');
    k.box(0, yc + 4, 0, 14.4, 1.5, 17, 0x11151a);
  }
  k.finish();
  return node;
}

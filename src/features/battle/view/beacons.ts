import { disposeRoom } from '../../../render/engine/dispose';
import * as T from 'three';
import { kit, joint, halo } from '../../../render/engine/finish';
import { blue, red, gold } from '../../../data/data';
import type { ControlPoint, DominationControl } from '../match/model';

export type BeaconPainter = (control: DominationControl | null | undefined, time: number) => void;

// The two light posts, platform strips and translucent scanner follow the
// collision surface. They stay behind the fighters and never block projectiles.
function build(scene: T.Scene, z: ControlPoint) {
  const mount = joint(scene, z.x, -z.y, -9);
  const base = kit(mount, false);
  const angle = -Math.atan(z.slope);
  const radius = z.radius * Math.hypot(1, z.slope);
  const light = new T.MeshBasicMaterial({ color: gold, fog: false });
  const glowing = (x: number, y: number, depth: number, w: number, h: number, l: number, rot = 0): void => {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, l), light);
    mesh.position.set(x, y, depth);
    mesh.rotation.z = rot;
    mount.add(mesh);
  };
  const sprites: T.Sprite[] = [];
  base.box(0, 1.3, 1, radius * 2, 2.4, 29, 0x263746, angle);
  glowing(0, 2.9, 14, 2 * radius, 0.95, 2, angle);
  glowing(0, 2.9, -10, 2 * radius, 0.95, 2, angle);
  for (const side of [-1, 1]) {
    const x = side * z.radius,
      y = -z.slope * x;
    base.box(x, y + 3, -2, 15, 7, 23, 0x151c24);
    base.box(x, y + 7, -2, 11, 2, 20, 0x899cac);
    base.box(x, y + 19, -4, 7, 25, 10, 0x152535);
    base.box(x, y + 27, -4, 11, 9, 13, 0x526576);
    base.box(x, y + 32, -4, 9, 2, 11, 0x131b26);
    glowing(x, y + 18, 1.3, 2, 16, 1);
    glowing(x, y + 29, -4, 11.3, 2.6, 13.3);
    glowing(x, y + 34, -4, 5, 1.5, 5);
    sprites.push(halo(mount, x, y + 34, 1, 46, 52, gold, 0.75));
    for (let i = 0; i < 5; i++) {
      const px = side * (z.radius - 12 - 10 * i);
      glowing(px, 2.9 - px * z.slope, 3, 3, 0.63, 13, angle);
    }
  }
  base.finish();
  const uniforms = {
    tint: { value: light.color },
    clock: { value: 0 },
    charge: { value: 0 },
    span: { value: 2 * z.radius },
    grade: { value: z.slope },
    flash: { value: 0 },
  };
  const field = new T.Mesh(
    new T.PlaneGeometry(2 * z.radius, 82),
    new T.ShaderMaterial({
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      uniforms,
      vertexShader: `
      uniform float grade;
      varying vec2 coords;
      void main(){
        coords=uv;
        vec3 p=position;
        p.y-=grade*p.x;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
      fragmentShader: `
      varying vec2 coords;
      uniform float clock, span, charge, flash;
      uniform vec3 tint;
      void main(){
        float x = min(coords.x,1.-coords.x)*span;
        float y = coords.y;
        float scan = fract(clock*.66);
        float beam = exp(-x*.31)*.72 + exp(-x*2.7)*1.6;
        float line = 1.-smoothstep(.0,.016,abs(y-scan));
        float stripes = smoothstep(.91,1.,fract(y*20.-clock*1.6));
        float alpha = (beam+.042+.18*line+.054*stripes+.26*charge+.48*flash)*(1.-y)*(1.-y);
        alpha+=.42*exp(-y*24.);
        gl_FragColor=vec4(tint,alpha);
      }`,
    }),
  );
  field.position.set(0, 42, -7);
  mount.add(field);
  return { mount, light, uniforms, sprites };
}

type Marker = ReturnType<typeof build>;

export function beacons(scene: T.Scene): BeaconPainter {
  let level: DominationControl['level'] | undefined;
  let markers: Marker[] = [];
  const color = (id: number): string => (id === 0 ? blue : id === 1 ? red : gold);
  const target = new T.Color();
  return (control, time) => {
    if (level !== control?.level) {
      for (const marker of markers) disposeRoom(marker.mount);
      level = control?.level;
      markers = [];
    }
    if (!control) return;
    for (const [index, z] of control.points.entries()) {
      const { mount, light, uniforms, sprites } = (markers[index] ??= build(scene, z));
      mount.visible = true;
      light.color.set(color(z.owner));
      if (z.contested) light.color.set(Math.sin(8 * time) > 0 ? blue : red);
      else if (z.taking !== -1) light.color.lerp(target.set(color(z.taking)), 0.24 + z.progress * 0.76);
      uniforms.clock.value = time;
      uniforms.flash.value = z.pulse;
      uniforms.charge.value = z.progress;
      for (const s of sprites) {
        s.material.color.copy(light.color);
        s.material.opacity = 0.65 + 0.11 * Math.cos(time * 4) + 0.48 * z.pulse;
      }
    }
  };
}

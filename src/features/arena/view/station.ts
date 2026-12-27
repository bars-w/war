import * as T from 'three';
import { halo } from '../../../render/engine/finish';
import type { Ironwork } from './maps.types';

// Moving instruments live behind the combat plane. Leave the letter signs
// and the full height of a standing character clear of the projected image.
function weather(scene: T.Object3D, p: Ironwork): (t: number) => void {
  const cyan = 0x75eeff;
  p.box(1510, 530, -118, 107, 28, 63, 0x182338);
  p.box(1510, 516, -118, 89, 6, 56, 0x486078);
  p.glow(1510, 513, -88, 67, 3, 6, cyan);
  halo(scene, 1510, -511, -76, 163, 40, 0x1bdfff, 0.76);
  const scope = new T.Group();
  scene.add(scope);
  scope.position.set(1510, -441, -109);
  const globe = new T.Mesh(
    new T.SphereGeometry(36, 36, 22),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 coord;varying vec3 eye;
      void main(){coord=uv;eye=normalMatrix*normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 coord;varying vec3 eye;
      void main(){
        vec2 st=coord*vec2(16.,9.);
        vec2 w=max(fwidth(st),vec2(.001));
        vec2 lines=abs(fract(st+.5)-.5)/w;
        float grid=1.-smoothstep(.0,1.1,min(lines.x,lines.y));
        float rim=pow(1.-abs(normalize(eye).z),1.85);
        float bright=clamp(.65*grid+rim,0.,1.);
        gl_FragColor=vec4(mix(vec3(.015,.23,.42),vec3(.49,1.,1.),bright),.29+.46*bright);
      }`,
    }),
  );
  scope.add(globe);
  const ring = new T.Mesh(new T.TorusGeometry(49, 0.65, 6, 72), new T.MeshBasicMaterial({ color: cyan }));
  ring.rotation.set(1.13, 0.53, 0.2);
  scope.add(ring);
  const probe = new T.Mesh(new T.OctahedronGeometry(3.2), new T.MeshBasicMaterial({ color: 0xffe6a3 }));
  ring.add(probe);
  halo(probe, 0, 0, 1, 29, 25, 0xffcf82);
  return (t: number): void => {
    globe.rotation.set(0.24, t * 0.39, 0.32);
    scope.position.y = -441 + 2.7 * Math.sin(t * 1.6);
    probe.position.set(49 * Math.cos(t * 1.13), 49 * Math.sin(t * 1.13), 0);
  };
}

function vents(scene: T.Object3D, p: Ironwork): (t: number) => void {
  const clock = { value: 0 };
  const vapor = new T.ShaderMaterial({
    uniforms: { clock },
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 v;varying float offset;
      void main(){
        offset=instanceMatrix[3].x*.67;v=uv;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `varying vec2 v;varying float offset;uniform float clock;
      void main(){
        float t=clock*2.+offset;
        float y=v.y;
        float f=t-6.5*y;
        float flow=sin(f*3.1+sin(f+9.*v.x));
        float w=.05+.38*y;
        float x=(v.x-.5)/w+.28*sin(.86*f)*y+.095*flow;
        float exhaust=1.-smoothstep(.07,1.,abs(x));
        float pressure=smoothstep(-.64,.72,sin(.77*t-y*1.8));
        float shape=exhaust*pow(1.-y,1.35)*(.44+.15*flow+.16*sin(f+24.*v.x));
        gl_FragColor=vec4(.71,.81,.95,pressure*shape);
      }`,
  });
  const jets: [number, number][] = [
    [2145, 655],
    [2527, 637],
    [827, 914],
    [2814, 907],
    [2220, 922],
    [2460, 922],
    [3677, 914],
  ];
  const steam = new T.InstancedMesh(new T.PlaneGeometry(125, 132), vapor, jets.length);
  const at = new T.Matrix4();
  jets.forEach(([x, y], i) => {
    p.post(x, y + 47, -81, 14, 86, 0x584961);
    for (const dy of [5, 17, 75]) p.post(x, y + dy, -81, 22, 6, 0x8798a6);
    p.glow(x, y + 25, -73, 8, 2, 2, 0xf5a234);
    steam.setMatrixAt(i, at.makeTranslation(x, -y + 64, -72));
  });
  scene.add(steam);
  return (t: number): void => {
    clock.value = t;
  };
}

export function instruments(scene: T.Object3D, p: Ironwork): (time: number) => void {
  const scan = weather(scene, p),
    steam = vents(scene, p);
  const lights: T.Sprite[] = [];
  for (const s of [-1, 1]) {
    const x = 3220 + s * 109;
    p.box(x, 733, -111, 22, 172, 26, 0x1a2539);
    for (let i = 0; i < 5; i++) {
      const y = 692 + i * 22;
      p.glow(x, y, -96, 11, 5, 3, 0xff9638, s * 0.37);
      lights.push(halo(scene, x, -y, -89, 53, 35, 0xfe8128));
    }
  }
  return (time: number): void => {
    scan(time);
    steam(time);
    for (const [i, light] of lights.entries())
      light.material.opacity = 0.1 + 0.83 * Math.max(0, Math.cos(3.4 * time + (i % 5))) ** 3;
  };
}

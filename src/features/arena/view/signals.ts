import * as T from 'three';
import { halo } from '../../../render/engine/finish';
import type { LaunchPad } from '../config';
import type { Ironwork } from './maps.types';

// The local signs are fixed in the world, unlike the team-coloured HUD.
export function signals(scene: T.Object3D, p: Ironwork): void {
  const dark = 0x141d2e;
  function plate(x: number, y: number, z: number, number: string, label: string, tint: string): void {
    const el = document.createElement('canvas');
    el.width = 768;
    el.height = 192;
    const c = el.getContext('2d');
    if (!c) throw new Error('2D canvas context is unavailable');
    c.fillStyle = '#10192a';
    c.fillRect(0, 0, 768, 192);
    c.fillStyle = tint;
    c.fillRect(0, 0, 180, 192);
    c.font = '900 144px sans-serif';
    c.textAlign = 'center';
    c.fillStyle = '#10192a';
    c.fillText(number, 91, 150);
    c.textAlign = 'left';
    c.fillStyle = tint;
    c.font = 'bold 29px sans-serif';
    c.fillText('С Е К Т О Р   /   0 7', 216, 59);
    c.fillStyle = '#fff6de';
    c.font = 'bold 65px sans-serif';
    c.fillText(label, 211, 142, 522);
    const map = new T.CanvasTexture(el);
    map.colorSpace = T.SRGBColorSpace;
    const sign = new T.Mesh(new T.PlaneGeometry(127, 32), new T.MeshBasicMaterial({ map }));
    scene.add(sign);
    sign.position.set(x, -y, z);
    p.box(x, y, z - 6, 134, 37, 11, dark);
    p.glow(x, y - 18, z, 82, 1, 1, 0xffdb96);
  }
  plate(1510, 393, -96, 'A', 'МЕТЕО', '#84e6fc');
  plate(2176, 477, -106, 'B', 'ТУРБИНА', '#ffcd77');
  plate(3220, 650, -87, 'C', 'ТЕРМИНАЛ', '#ffbc58');
  // Translucent cones taper at the source. Keep all haze behind players.
  const geo = new T.PlaneGeometry(1, 1);
  const lamp = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `varying vec2 v; varying vec3 tint;
   void main(){v=uv;tint=instanceColor;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 v; varying vec3 tint;
   void main(){
    float u=1.-v.y;
    float x=abs(v.x-.5)/(.056+.44*u);
    float edge=1.-smoothstep(.26,1.,x);
    float beam=edge*pow(v.y,1.6)*(.38+.26*exp(-u*16.));
    gl_FragColor=vec4(tint,beam);
   }`,
  });
  const lamps: [number, number][] = [
    [142, 640],
    [340, 640],
    [1411, 402],
    [1614, 402],
    [2160, 433],
    [2520, 411],
    [3092, 620],
    [3350, 620],
    [4340, 640],
    [4550, 640],
  ];
  for (let x = 185; x < 4620; x += 440) lamps.push([x, 884]);
  const cones = new T.InstancedMesh(geo, lamp, lamps.length);
  const s = new T.Object3D();
  lamps.forEach(([x, y], i) => {
    const cool = y > 860 ? x < 2820 : x > 1300 && x < 1700;
    const tint = cool ? (y > 860 && x < 1650 ? 0x57d8b8 : 0x75ddff) : 0xffae56;
    const h = y > 860 ? 118 : 204;
    p.box(x, y - 6, -69, 50, 10, 16, dark);
    p.glow(x, y, -65, 36, 3, 12, cool ? 0xc1faff : 0xffedb5);
    halo(scene, x, -y, -54, 124, 62, tint, 0.85);
    s.position.set(x, -y - h / 2, -56);
    s.scale.set(h * 0.95, h, 1);
    s.updateMatrix();
    cones.setMatrixAt(i, s.matrix);
    cones.setColorAt(i, new T.Color(tint));
  });
  scene.add(cones);
}

export function launchers(scene: T.Object3D, p: Ironwork, pads: readonly LaunchPad[]): (t: number) => void {
  const arrows: { arrow: T.Group; y: number; j: number }[] = [];
  for (const [x, y] of pads) {
    p.box(x, y - 1, 0, 91, 5, 75, 0x0b1626);
    for (const side of [-1, 1]) {
      p.box(x + 42 * side, y - 3, 0, 8, 7, 78, 0xe68826);
      p.glow(x + 34 * side, y - 4, 0, 3, 2, 70, 0x63f6ff);
    }
    for (let j = 0; j < 6; j++) p.glow(x, y - 4, -28 + j * 11, 55, 1, 3, 0x24b7db);
    halo(scene, x, -y, 2, 129, 38, 0x39e6ff, 0.82);
    for (let j = 0; j < 3; j++) {
      const arrow = new T.Group();
      for (const side of [-1, 1]) {
        const arm = new T.Mesh(
          new T.BoxGeometry(15, 3, 2),
          new T.MeshBasicMaterial({
            color: 0x84faff,
            transparent: true,
            depthWrite: false,
          }),
        );
        arm.position.x = side * 6.5;
        arm.rotation.z = -side * 0.48;
        arrow.add(arm);
      }
      arrow.position.set(x, -y, -12);
      scene.add(arrow);
      arrows.push({ arrow, y, j });
    }
  }
  return (t: number): void => {
    for (const { arrow, y, j } of arrows) {
      const u = (t * 1.04 + j / 3) % 1;
      arrow.position.y = -y + 12 + u * 40;
      for (const arm of arrow.children)
        if (arm instanceof T.Mesh && arm.material instanceof T.MeshBasicMaterial)
          arm.material.opacity = Math.sin(u * Math.PI);
    }
  };
}

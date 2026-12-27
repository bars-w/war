import * as T from 'three';
import { ironwork } from './ironwork';
import type { Ironwork, MapPoint2, MapPoint3 } from './maps.types';

type Bud = readonly [matrix: T.Matrix4, color: T.Color];
type Grove = readonly [branches: Bud[], flowers: Bud[]];

// A curved hip roof. Each of the four slopes shares the profile of the same
// upturned corners. Build the tile courses in one mesh for the entire tower.
function bellTower(scene: T.Object3D, frame: Ironwork, x: number, z: number): void {
  const tiles: number[] = [],
    colors: number[] = [];
  const timber = 0x932e27,
    brass = 0xf6b765,
    blue = 0x182338;
  for (let tier = 0; tier < 4; tier++) {
    const y = 347 + tier * 125,
      radius = 145 + tier * 21;
    const top = tier === 0 ? 0.03 : 0.32;
    function point(u: number, v: number, side: number): MapPoint3 {
      const r = radius * (top + (1 - top) * v);
      const h = y - (tier === 0 ? 84 : 48) * (1 - v) ** 2 - 26 * Math.pow(u, 6) * v * v;
      const a = (side * Math.PI) / 2 + 0.1;
      return [x + r * (u * Math.cos(a) - Math.sin(a)), -h, z + r * (Math.cos(a) + u * Math.sin(a))];
    }
    for (let side = 0; side < 4; side++) {
      for (let j = 0; j < 7; j++) {
        const v = j / 7;
        for (let i = 0; i < 32; i++) {
          const u = i / 16 - 1;
          const row: readonly [MapPoint3, MapPoint3, MapPoint3, MapPoint3] = [
            point(u, v, side),
            point(u + 1 / 16, v, side),
            point(u, (j + 1) / 7, side),
            point(u + 1 / 16, (j + 1) / 7, side),
          ];
          const color = new T.Color(i % 2 ? 0x2d4556 : 0x203447);
          for (const k of [0, 2, 1, 1, 2, 3] as const) {
            tiles.push(...row[k]);
            const light = k < 2 ? 1.38 : 0.77;
            colors.push(color.r * light, color.g * light, color.b * light);
          }
        }
      }
    }
    // Warm shoji behind the balcony, beams and ridge caps.
    frame.box(x, y + 64, z, radius * 1.1, 130, radius, blue);
    for (let j = -4; j <= 4; j++) {
      const dx = j * radius * 0.11;
      frame.glow(
        x + dx,
        y + 44,
        z + radius * 0.51,
        radius * 0.09,
        49,
        6,
        (tier + j) % 3 === 0 ? 0xffab5d : 0xf9d89a,
      );
      frame.box(x + dx, y + 44, z + radius * 0.54, 2, 51, 4, timber);
    }
    for (const dy of [29, 47, 63]) frame.box(x, y + dy, z + radius * 0.54, radius, 3, 6, timber);
    for (const side of [-1, 1]) {
      const pillar = x + side * radius * 0.56;
      frame.box(pillar, y + 50, z + radius * 0.47, 12, 126, 22, timber);
      frame.bar(pillar, y + 38, pillar + side * radius * 0.24, y + 3, z + radius * 0.5, 11, 14, timber);
      frame.box(pillar, y + 21, z + radius * 0.5, 21, 6, 25, brass);
      const eave = radius * 1.1;
      for (let i = 0; i < 10; i++) {
        const u = i / 10,
          v = (i + 1) / 10;
        const h = (q: number): number => y - 26 * q ** 6;
        for (const [dy, w, c] of [
          [4, 19, blue],
          [14, 5, timber],
          [-3, 2, brass],
        ] as const) {
          frame.bar(
            x + side * eave * u,
            h(u) + dy,
            x + side * eave * v,
            h(v) + dy,
            z + radius * 1.08,
            w,
            36,
            c,
          );
        }
      }
      frame.post(x + side * eave, y - 35, z + radius * 1.08, 5, 32, brass);
      frame.ball(x + side * eave, y - 52, z + radius * 1.08, 10, 12, 10, brass);
    }
    for (let i = -6; i <= 6; i++)
      frame.box(x + i * 0.118 * radius, y + 76, z + radius * 0.62, 4, 36, 7, timber);
    for (const [dy, d, c] of [
      [61, 5, timber],
      [82, 3, brass],
      [91, 14, blue],
    ] as const)
      frame.box(x, y + dy, z + radius * 0.6, radius * 1.61, d, 20, c);
  }
  frame.box(x, 900, z, 310, 264, 240, blue);
  frame.post(x, 211, z, 6, 134, brass);
  for (let j = 0; j < 8; j++) frame.post(x, 245 - j * 10, z, 51 - 5 * j, 5, brass);
  frame.ball(x, 155, z, 17, 20, 17, brass);
  const surface = new T.BufferGeometry();
  surface.setAttribute('position', new T.Float32BufferAttribute(tiles, 3));
  surface.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  surface.computeVertexNormals();
  scene.add(
    new T.Mesh(
      surface,
      new T.MeshStandardMaterial({
        vertexColors: true,
        side: T.DoubleSide,
        roughness: 0.79,
      }),
    ),
  );
}

// Clustered blossom canopies with shaded undersides and separate windblown petals.
// This generator is local to the scenery and never consumes match randomness.
export function garden(scene: T.Object3D): (t: number) => void {
  const wood = ironwork(scene, 1600, new T.MeshStandardMaterial({ roughness: 0.84 }));
  bellTower(scene, wood, 482, -532);
  let seed = 684;
  const rand = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const groves: Grove[] = [];
  const dummy = new T.Object3D();
  function bud(
    group: Bud[],
    x: number,
    y: number,
    z: number,
    size: number,
    color: T.ColorRepresentation,
  ): void {
    dummy.position.set(x, -y, z);
    dummy.rotation.set(rand() * 0.57, (rand() - 0.5) * 0.8, (rand() - 0.5) * 0.45);
    dummy.scale.set(size * (0.88 + rand() * 0.32), size * (0.35 + rand() * 0.22), size * 0.86);
    dummy.updateMatrix();
    group.push([dummy.matrix.clone(), new T.Color(color)]);
  }
  function tree(x: number, y: number, z: number, s: number): void {
    const branches: Bud[] = [],
      flowers: Bud[] = [];
    groves.push([branches, flowers]);
    function branch(a: MapPoint2, b: MapPoint2, d: number): void {
      wood.tube(x + a[0] * s, y + a[1] * s, x + b[0] * s, y + b[1] * s, z, d * s, 0x38212e);
      wood.ball(x + a[0] * s, y + a[1] * s, z, d * s, d * s, d * s, 0x38212e);
    }
    const trunk = [
      [0, 414],
      [-21, 248],
      [26, 161],
      [7, 111],
      [36, 42],
    ] as const;
    for (let j = 1; j < trunk.length; j++) {
      const from = trunk[j - 1];
      const to = trunk[j];
      if (from && to) branch(from, to, 40 - j * 7);
    }
    for (let j = 0; j < 15; j++) {
      const sign = j % 2 ? 1 : -1;
      const wide = j / 15;
      const dx = sign * (34 + wide * 166 + rand() * 39),
        dy = wide * 133 + rand() * 79;
      const bend: MapPoint2 = [dx * 0.6, dy + 39 + rand() * 29];
      branch(trunk[j < 6 ? 3 : 2], bend, 7 + wide * 5);
      branch(bend, [dx, dy], 6);
      branch(bend, [dx * 0.77, dy - 9], 4);
      const cx = x + dx * s,
        cy = y + dy * s;
      const shade = rand();
      for (let i = 0; i < 22; i++) {
        const a = i * 2.4,
          r = Math.sqrt(i / 22),
          size = 22 + rand() * 32;
        const px = cx + Math.cos(a) * r * 73 * s,
          py = cy + r * 38 * s + rand() * 30 * s;
        const pz = z + Math.sin(a) * r * 52 * s;
        const color = r + rand() * 0.41 + shade * 0.19;
        bud(
          branches,
          px,
          py,
          pz,
          size * s,
          color < 0.53 ? 0xffcbbf : color < 0.85 ? 0xf18a9a : color < 1.17 ? 0xd75279 : 0x932f60,
        );
        for (let m = 0; m < 4; m++) {
          bud(
            flowers,
            px + (rand() - 0.5) * size * 2.9 * s,
            py + (rand() - 0.65) * size * s,
            pz + size * 0.81 * s,
            (3 + rand() * 6) * s,
            rand() > 0.54 ? 0xffc2c5 : 0xb83969,
          );
        }
      }
    }
  }
  tree(30, 302, -322, 0.83);
  tree(682, 480, -282, 0.93);
  tree(1220, 570, -275, 0.7);
  tree(3960, 520, -320, 0.82);
  tree(4570, 355, -275, 0.79);
  wood.finish();
  const clock = { value: 0 };
  const foliage = new T.MeshBasicMaterial();
  foliage.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = clock;
    shader.vertexShader =
      'varying vec3 canopy;uniform float windTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      vec3 transformed = position;
      vec3 center=instanceMatrix[3].xyz;
      float breeze=sin(windTime*1.24+center.x*.018+center.z*.011);
      transformed.x+=.094*breeze;
      transformed.y+=.083*sin(center.y*.031+windTime*2.15);
      canopy=(instanceMatrix*vec4(transformed,1.)).xyz;
      vColor.rgb*=mix(vec3(.41,.32,.49),vec3(1.12,1.,.98),smoothstep(-.73,.79,normal.y-.42*normal.x));
    `,
      );
    shader.fragmentShader =
      'varying vec3 canopy;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      vec3 p=canopy*vec3(.69,.85,.58);
      float cloud=sin(p.x+sin(p.y))*sin(p.y+p.z)+.49*sin(2.4*p.y+p.x)*sin(2.15*p.z);
      float detail=1.-smoothstep(.85,3.8,length(fwidth(p)));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.22,.095,.154),.21);
      diffuseColor.rgb*=.78+.12*sin(.26*p.x+.13*p.y)*sin(.28*p.y+.19*p.z)
        +detail*(.28*smoothstep(.22,.6,cloud)-.21*smoothstep(.22,.62,-cloud));
    `,
      );
  };
  const bough = new T.IcosahedronGeometry(1, 1),
    blossom = new T.OctahedronGeometry(1);
  // Individual bounds keep the garden out of the turbine hall's render pass.
  for (const [branches, flowers] of groves) {
    const layers: readonly (readonly [T.BufferGeometry, readonly Bud[]])[] = [
      [bough, branches],
      [blossom, flowers],
    ];
    for (const [geometry, points] of layers) {
      const grove = new T.InstancedMesh(geometry, foliage, points.length);
      points.forEach(([m, c], i) => {
        grove.setMatrixAt(i, m);
        grove.setColorAt(i, c);
      });
      scene.add(grove);
    }
  }
  const petals = new T.InstancedMesh(new T.OctahedronGeometry(1), new T.MeshBasicMaterial(), 195);
  const seeds = Array.from({ length: petals.count }, (_, i) => {
    petals.setColorAt(i, new T.Color(i % 3 ? 0xffbbca : 0xffe6dc));
    return [rand(), rand(), rand(), rand()] as const;
  });
  petals.frustumCulled = false;
  scene.add(petals);
  return (t: number): void => {
    clock.value = t;
    for (const [i, [a, b, c, d]] of seeds.entries()) {
      const phase = 6.28 * c + t * (1.4 + d);
      const p = (a + t * (0.052 + 0.05 * c)) % 1;
      const x = (i % 2 ? -180 : 3500) + b * 1370 + 205 * p + 18 * Math.sin(phase);
      dummy.position.set(x, -220 - 615 * p + 13 * Math.cos(phase), -180 + 151 * d);
      dummy.rotation.set(phase, 0.68 * Math.sin(phase), phase * 0.61);
      dummy.scale.set(6, 2.4, 0.78).multiplyScalar(Math.sin(Math.PI * p) * (0.5 + d * 0.62));
      dummy.updateMatrix();
      petals.setMatrixAt(i, dummy.matrix);
    }
    petals.instanceMatrix.needsUpdate = true;
  };
}

import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { texture } from '../../resources/textures';

export const back = texture('hangar');
export const skinMap = texture('armor');
export const bridge = texture('trim');

export function haze(): T.CanvasTexture {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) throw new Error('2D canvas context is unavailable');
  ctx.canvas.width = ctx.canvas.height = 128;
  const radial = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  const stops: readonly (readonly [number, string])[] = [
    [0, '#fff'],
    [0.11, '#ffffffaa'],
    [0.27, '#ffffff48'],
    [0.65, '#ffffff12'],
    [1, '#ffffff00'],
  ];
  for (const [offset, color] of stops) radial.addColorStop(offset, color);
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, 128, 128);
  return new T.CanvasTexture(ctx.canvas);
}
export const spark = haze();

export function halo(
  parent: T.Object3D,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  color: T.ColorRepresentation,
  opacity = 0.7,
): T.Sprite {
  const sprite = new T.Sprite(
    new T.SpriteMaterial({
      map: spark,
      color,
      transparent: true,
      opacity,
      blending: T.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  sprite.position.set(x, y, z);
  sprite.scale.set(w, h, 1);
  parent.add(sprite);
  return sprite;
}

const casing = new T.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.48,
  bumpMap: skinMap,
  bumpScale: 0.105,
  roughness: 0.43,
});
// Local planar UVs follow each armour plate as its bone rotates.
casing.onBeforeCompile = (shader) => {
  shader.uniforms.trim = { value: skinMap };
  shader.uniforms.skyTex = { value: back };
  shader.fragmentShader =
    'uniform sampler2D trim;uniform sampler2D skyTex;\n' +
    shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `
vec3 scratches=texture2D(trim,vPaintUV).rgb;
float paint=dot(scratches,vec3(.3,.55,.15));
float weave=step(.24,vPaintUV.x)*step(vPaintUV.x,.75)*step(.75,vPaintUV.y);
float scratch=clamp(paint*1.72-.17,0.,.71);
vec3 bright=diffuseColor.rgb*(.38+scratches*5.7);
diffuseColor.rgb=mix(bright,min(scratches*vec3(1.,1.02,1.05),vec3(.85)),scratch);
diffuseColor.rgb+=step(.15,scratches.r-scratches.b)*scratches*.52;
diffuseColor.rgb+=mix(vec3(.006),vec3(.014,.02,.024),weave);
`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor=clamp(.56-paint*.93+weave*.4,.26,.88);',
      );
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    `
vec3 r=reflect(-normalize(vViewPosition),normal);
vec3 sky=texture2D(skyTex,r.xy*.47+.5).rgb;
float edgeLight=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
float sheen=smoothstep(.22,.32,r.y)*(1.-smoothstep(.38,.57,r.y));
float stripe=pow(abs(r.x),24.);
outgoingLight+= (sky*.32 + vec3(.42,.52,.62)*sheen + vec3(.38,.52,.62)*stripe)*(.41+min(.9,paint*2.8))*(.03+diffuseColor.g)*(1.-weave*.95);
outgoingLight+=edgeLight*vec3(.22,.46,.6)*(.11+paint*2.7);
#include <opaque_fragment>`,
  );
  shader.vertexShader =
    'varying vec2 vPaintUV;\n' +
    shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvPaintUV=uv;');
  shader.fragmentShader = 'varying vec2 vPaintUV;\n' + shader.fragmentShader;
};
const light = new T.MeshBasicMaterial({ vertexColors: true });
const grey = 0x9aabba;

type ShellRow = readonly [
  height: number,
  depth: number,
  width: number,
  forwardOffset?: number,
  bevel?: number,
];

function vertexAttribute(geometry: T.BufferGeometry, name: 'position' | 'normal'): T.BufferAttribute {
  const attribute = geometry.getAttribute(name);
  if (!(attribute instanceof T.BufferAttribute)) {
    throw new Error(`Geometry attribute "${name}" is not a BufferAttribute`);
  }
  return attribute;
}

// All static pieces on the same moving joint share one geometry per finish.
export function kit(group: T.Object3D, detail = true, surface: T.Material = casing) {
  const surfaces: [T.BufferGeometry[], T.BufferGeometry[]] = [[], []];
  let nextTile: number | null = null;
  function tile(id: number): void {
    nextTile = id;
  }
  function add(
    geo: T.BufferGeometry,
    x: number,
    y: number,
    z: number,
    c: T.ColorRepresentation,
    rz = 0,
    rx = 0,
    ry = 0,
  ): void {
    if (geo.index) geo = geo.toNonIndexed();
    geo.rotateX(rx);
    geo.rotateY(ry);
    geo.rotateZ(rz);
    geo.translate(x, y, z);
    const id =
      nextTile ??
      (c === 0x2a343a ? 1 : c === 0x151c24 ? 2 : c === 0x070b0e || c === 0x141b21 || c === 0x212933 ? 12 : 0);
    nextTile = null;
    const p = vertexAttribute(geo, 'position');
    const n = vertexAttribute(geo, 'normal');
    const uv: number[] = [];
    const colors: number[] = [];
    const col = new T.Color(c);
    const em = typeof c === 'string';
    geo.computeBoundingBox();
    const bounds = geo.boundingBox;
    if (!bounds) throw new Error('Geometry bounding box is unavailable');
    const { min: lo, max: hi } = bounds;
    const m = hi.clone().sub(lo);
    // Select a single projection per triangle so the UVs stay continuous on bevels.
    let axis: 0 | 1 | 2 = 0;
    let orient = false;
    for (let i = 0; i < p.count; i++) {
      if (i % 3 === 0) {
        const nx = n.getX(i),
          ny = n.getY(i),
          nz = n.getZ(i);
        axis = Math.abs(nx) > Math.max(Math.abs(ny), Math.abs(nz)) ? 0 : Math.abs(ny) > Math.abs(nz) ? 1 : 2;
        orient = axis === 2 ? nz < 0 : axis === 0 ? nx > 0 : false;
      }
      const xx = (p.getX(i) - lo.x) / (m.x || 1),
        yy = (p.getY(i) - lo.y) / (m.y || 1),
        zz = (p.getZ(i) - lo.z) / (m.z || 1);
      let sx = axis === 0 ? zz : xx;
      const sy = axis === 1 ? zz : yy;
      if (orient) sx = 1 - sx;
      uv.push(((id % 4) + 0.012 + 0.976 * sx) * 0.25, 1 - ((id >> 2) + 0.012 + 0.976 * (1 - sy)) * 0.25);
      const shading = em ? 1 : 1 + 0.16 * n.getY(i);
      colors.push(col.r * shading, col.g * shading, col.b * shading);
    }
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    surfaces[em ? 1 : 0].push(geo);
  }
  // A tapered, octagonal shell defined by rows of [height, depth, width, forward offset, bevel].
  function shell(c: T.ColorRepresentation, rows: readonly ShellRow[], dx = 0, dz = 0, rz = 0, dy = 0): void {
    const a: number[] = [];
    const idx: number[] = [];
    rows.forEach(([y, d, w, x = 0, k = 0.24], i) => {
      const m = d / 2,
        b = w / 2,
        u = m * (1 - k),
        v = b * (1 - k);
      const corners: readonly (readonly [number, number])[] = [
        [m, v],
        [u, b],
        [-u, b],
        [-m, v],
        [-m, -v],
        [-u, -b],
        [u, -b],
        [m, -v],
      ];
      for (const [q, r] of corners) a.push(x + q, y, r);
      if (i)
        for (let j = 0; j < 8; j++) {
          const p = i * 8 + j,
            n = i * 8 + ((j + 1) % 8);
          idx.push(p - 8, p, n, n, n - 8, p - 8);
        }
    });
    const top = rows.length * 8 - 8;
    for (let i = 1; i < 7; i++) idx.push(0, i, i + 1, top, top + i + 1, top + i);
    let geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(a, 3));
    geo.setIndex(idx);
    if (detail) {
      geo.computeVertexNormals();
      const smooth = vertexAttribute(geo.toNonIndexed(), 'normal');
      geo = geo.toNonIndexed();
      geo.computeVertexNormals();
      const normal = vertexAttribute(geo, 'normal');
      for (let i = 0; i < normal.count; i++) {
        const n = new T.Vector3().fromBufferAttribute(normal, i),
          m = new T.Vector3().fromBufferAttribute(smooth, i);
        n.lerp(m, 0.43).normalize();
        normal.setXYZ(i, n.x, n.y, n.z);
      }
    } else {
      geo = geo.toNonIndexed();
      geo.computeVertexNormals();
    }
    add(geo, dx, dy, dz, c, rz);
  }
  function box(
    x: number,
    y: number,
    z: number,
    d: number,
    h: number,
    w: number,
    c: T.ColorRepresentation,
    rz = 0,
    bevel = 0.13,
  ): void {
    if (!detail || Math.min(d, h, w) < 0.33 || !bevel) {
      add(new T.BoxGeometry(d, h, w), x, y, z, c, rz);
      return;
    }
    const k = Math.min(d, w, h) * bevel;
    shell(
      c,
      [
        [-h / 2, d - k * 1.6, w - k * 1.6],
        [-h / 2 + k, d, w],
        [h / 2 - k, d, w],
        [h / 2, d - k * 1.6, w - k * 1.6],
      ],
      x,
      z,
      rz,
      y,
    );
  }
  function pin(
    x: number,
    y: number,
    z: number,
    r: number,
    len: number,
    c: T.ColorRepresentation,
    axis: 'x' | 'y' | 'z' = 'z',
    n = 12,
  ): void {
    add(
      new T.CylinderGeometry(r, r, len, detail ? n : 6),
      x,
      y,
      z,
      c,
      axis === 'x' ? Math.PI / 2 : 0,
      axis === 'z' ? Math.PI / 2 : 0,
    );
  }
  function bolt(x: number, y: number, z: number, r = 0.29): void {
    if (!detail) return;
    pin(x, y, z, r, 0.23, grey, 'z', 6);
    pin(x, y, z + Math.sign(z) * 0.13, r * 0.56, 0.08, 0x0c1318, 'z', 6);
  }
  function ball(
    x: number,
    y: number,
    z: number,
    d: number,
    h: number,
    w: number,
    c: T.ColorRepresentation,
  ): void {
    add(new T.SphereGeometry(0.5, detail ? 14 : 7, detail ? 9 : 5).scale(d, h, w), x, y, z, c);
  }
  function finish(): void {
    surfaces.forEach((list, i) => {
      if (list.length) {
        const mesh = new T.Mesh(mergeGeometries(list), i ? light : surface);
        mesh.castShadow = mesh.receiveShadow = !i;
        group.add(mesh);
      }
    });
  }
  return { tile, box, shell, bolt, ball, pin, finish };
}

export function joint(parent: T.Object3D, x = 0, y = 0, z = 0): T.Group {
  const obj = new T.Group();
  obj.position.set(x, y, z);
  parent.add(obj);
  return obj;
}

casing.userData.shared = light.userData.shared = true;
spark.userData.shared = true;

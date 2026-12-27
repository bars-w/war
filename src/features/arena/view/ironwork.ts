import * as T from 'three';
import { bridge } from '../../../render/engine/finish';
import type { Ironwork, MapPoint2 } from './maps.types';

// Batched profiles for arch ribs, curved struts, jambs and working machinery.
// Distances use the collision coordinate system. Positive z faces the player.
const block = new T.BoxGeometry(),
  round = new T.CylinderGeometry(0.5, 0.5, 1, 12),
  oval = new T.SphereGeometry(0.5, 12, 8),
  hoop = new T.TorusGeometry(1, 0.035, 6, 40);
const painted = new T.MeshStandardMaterial({
  roughness: 0.65,
  metalness: 0.34,
});
painted.onBeforeCompile = (shader) => {
  shader.uniforms.patina = { value: bridge };
  shader.vertexShader =
    'varying vec3 steelPosition;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nsteelPosition=(instanceMatrix*vec4(position,1.)).xyz;',
    );
  shader.fragmentShader =
    'varying vec3 steelPosition;uniform sampler2D patina;\n' +
    shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
 vec2 p=steelPosition.xy+vec2(.31,1.)*steelPosition.z;
 vec3 oxide=texture2D(patina,vec2(.01,.265)+fract(p*vec2(.0013,.0032))*vec2(.98,.205)).rgb;
 float speck=texture2D(patina,vec2(.01,.52)+fract(p*.006)*vec2(.98,.19)).r;
 diffuseColor.rgb*=clamp(.53+oxide*2.7+speck*.95, .4, 1.44);
 diffuseColor.rgb+=vec3(.034,.019,.009)*smoothstep(.15,.55,speck);
 float left=min(steelPosition.x,4680.-steelPosition.x);
 float b=abs(steelPosition.x-2340.);
 float lamp=exp(-pow(abs(left-220.)*.012,2.))+exp(-pow(abs(left-1380.)*.010,2.))+exp(-pow(abs(left-1760.)*.013,2.));
 float ambient=0.36+0.38*smoothstep(-120.,23.,steelPosition.z);
 float sky=1.-smoothstep(235.,450.,b);
 float stripe=.5+.5*cos(.03*left);
 vec3 cold=vec3(.32,1.1,1.38)*sky*(.42+.45*stripe);
 vec3 warm=lamp*vec3(1.33,.68,.27);
 diffuseColor.rgb*=ambient*(vec3(.63,.78,.85)+warm+cold);

 `,
    );
};
const lit = new T.MeshBasicMaterial();

interface Batch {
  shape: T.BufferGeometry;
  light: boolean;
  parts: [matrix: T.Matrix4, color: T.Color][];
}

export function ironwork(parent: T.Object3D, cellSize = 720, metal: T.Material = painted): Ironwork {
  const groups = new Map<string, Batch>();
  const t = new T.Object3D();
  function place(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: T.ColorRepresentation,
    rot = 0,
    shape: T.BufferGeometry = block,
    light = false,
    rx = 0,
  ): void {
    const key = `${shape.id}:${light ? 1 : 0}:${Math.floor(x / cellSize)}`;
    let group = groups.get(key);
    if (!group) {
      group = { shape, light, parts: [] };
      groups.set(key, group);
    }
    t.position.set(x, -y, z);
    t.rotation.set(rx, 0, rot);
    t.scale.set(w, h, d);
    t.updateMatrix();
    group.parts.push([t.matrix.clone(), new T.Color(c)]);
  }
  const pin = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    c: T.ColorRepresentation,
    glow = false,
  ): void => place(x, y, z, w, h, w, c, 0, round, glow, Math.PI / 2);
  const tube = (
    x: number,
    y: number,
    u: number,
    v: number,
    z: number,
    d: number,
    c: T.ColorRepresentation,
    light = false,
  ): void =>
    place(
      (x + u) / 2,
      (y + v) / 2,
      z,
      d,
      Math.hypot(u - x, v - y) + 0.26,
      d,
      c,
      Math.atan2(u - x, v - y),
      round,
      light,
    );
  const bar = (
    x: number,
    y: number,
    u: number,
    v: number,
    z: number,
    h: number,
    d: number,
    c: T.ColorRepresentation,
    light = false,
  ): void =>
    place(
      (x + u) / 2,
      (y + v) / 2,
      z,
      Math.hypot(u - x, v - y) + 0.15,
      h,
      d,
      c,
      -Math.atan2(v - y, u - x),
      block,
      light,
    );
  function path(
    fn: (f: number) => MapPoint2,
    n: number,
    z: number,
    d: number,
    c: T.ColorRepresentation,
    light = false,
  ): void {
    let [x, y] = fn(0);
    for (let i = 1; i <= n; i++) {
      const [u, v] = fn(i / n);
      tube(x, y, u, v, z, d, c, light);
      x = u;
      y = v;
    }
  }
  function arc(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    z: number,
    d: number,
    c: T.ColorRepresentation,
    start = 0,
    end = Math.PI,
    light = false,
    n = 24,
  ): void {
    path(
      (f) => [cx + rx * Math.cos(start + (end - start) * f), cy - ry * Math.sin(start + (end - start) * f)],
      n,
      z,
      d,
      c,
      light,
    );
  }
  function finish(): void {
    for (const { shape, light, parts } of groups.values()) {
      const m = new T.InstancedMesh(shape, light ? lit : metal, parts.length);
      parts.forEach(([matrix, color], i) => {
        m.setMatrixAt(i, matrix);
        m.setColorAt(i, color);
      });
      m.computeBoundingSphere();
      parent.add(m);
    }
    groups.clear();
  }
  return {
    box: place,
    bar,
    pin,
    tube,
    arc,
    path,
    finish,
    post: (x, y, z, w, h, c) => place(x, y, z, w, h, w, c, 0, round),
    glow: (x, y, z, w, h, d, c, a = 0) => place(x, y, z, w, h, d, c, a, block, true),
    rim: (x, y, z, w, h, c, light = false) => place(x, y, z, w, h, w, c, 0, hoop, light),
    ball: (x, y, z, w, h, d, c, rot = 0) => place(x, y, z, w, h, d, c, rot, oval),
  };
}

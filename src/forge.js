// Local axes follow the skeleton. X is forward, Z runs from shoulder to shoulder.
import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { skinMap, back } from "./finish.js";
const lamp = new T.MeshBasicMaterial({
  vertexColors: true,
  side: T.DoubleSide,
});
const coating = new T.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.4,
  roughness: 0.36,
  side: T.DoubleSide,
});
coating.onBeforeCompile = (shader) => {
  shader.uniforms.grain = { value: skinMap };
  shader.vertexShader =
    "varying vec3 partPos;\n" +
    shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\npartPos=position;",
    );
  shader.fragmentShader =
    "varying vec3 partPos; uniform sampler2D grain;\n" +
    shader.fragmentShader
      .replace(
        "#include <map_fragment>",
        `
 vec2 spot=vec2(partPos.x+.69*partPos.z,partPos.y+.17*partPos.x-.43*partPos.z);
 float grainValue=texture2D(grain,vec2(.004,.755)+.235*fract(spot*.115)).g;
 float scuff=smoothstep(.15,.43,grainValue);
 diffuseColor.rgb=mix(diffuseColor.rgb*(.86+min(.24,grainValue*1.6)),vec3(.39,.43,.48),scuff*.41);
 `,
      )
      .replace(
        "#include <opaque_fragment>",
        `
 vec3 v=normalize(vViewPosition);
 vec3 ray=reflect(-v,normal);
 float rim=pow(1.-clamp(dot(normal,v),0.,1.),3.);
 float panel=smoothstep(.23,.43,ray.y)*(1.-smoothstep(.48,.66,ray.y));
 outgoingLight+=vec3(.46,.69,.88)*(rim*.36+panel*.107+pow(abs(ray.x),29.)*.14);
 #include <opaque_fragment>`,
      );
};
const glass = new T.ShaderMaterial({
  userData: { shared: true },
  vertexColors: true,
  side: T.DoubleSide,
  uniforms: { sky: { value: back } },
  vertexShader: `varying vec3 vN;varying vec3 vEye;varying vec3 shade;void main(){vN=normalMatrix*normal;vec4 p=modelViewMatrix*vec4(position,1.);vEye=-p.xyz;shade=color;gl_Position=projectionMatrix*p;}`,
  fragmentShader: `uniform sampler2D sky;varying vec3 vN;varying vec3 vEye;varying vec3 shade;
 void main(){
 vec3 n=normalize(vN),e=normalize(vEye);if(dot(n,e)<0.)n=-n;
 vec3 r=reflect(-e,n);float f=pow(1.-max(0.,dot(e,n)),2.);
 float line=r.y+.14*r.x;
 vec3 room=texture2D(sky,vec2(.5,.5)+.46*r.xy).rgb;
 float strip=smoothstep(.29,.32,line)*(1.-smoothstep(.53,.56,line));
 float glint=pow(max(0.,dot(r,normalize(vec3(-.69,.55,.44)))),50.);
 float post=pow(abs(r.x),44.)*smoothstep(-.4,.08,r.y);
 float slit=pow(max(0.,1.-abs(line-.08)),74.);
 vec3 col=.006+shade*(.02+.20*max(0.,r.y)+.11*pow(abs(r.x),4.)+.41*strip+.5*post+.16*slit);
 col+=room*(.13+shade*1.61)+vec3(.44,.8,1.)*f*.48;
 col+=vec3(.86,.95,1.)*(glint*1.65+.08*strip+.32*post+.069*slit);
 gl_FragColor=vec4(col,1.);
 #include <colorspace_fragment>
 }`,
});
// Batch the curved armour panels, inset glass and illuminated details by moving bone.
export function forge(parent, detail) {
  const layers = [[], [], []];
  function add(geo, c, kind = typeof c === "string" ? 2 : 0) {
    if (geo.index) geo = geo.toNonIndexed();
    if (!geo.attributes.normal) geo.computeVertexNormals();
    geo.deleteAttribute("uv");
    const n = geo.attributes.normal,
      rgb = new T.Color(c),
      data = [];
    for (let i = 0; i < n.count; i++) {
      const k = kind ? 1 : 0.88 + 0.12 * n.getY(i);
      data.push(k * rgb.r, k * rgb.g, k * rgb.b);
    }
    geo.setAttribute("color", new T.Float32BufferAttribute(data, 3));
    layers[kind].push(geo);
  }
  // Form an asymmetric curved shell from rings. Endpoints of the angular
  // interval can move for each ring, tapering the cheek and brow pieces.
  function loft(
    c,
    rows,
    {
      cut = Math.PI,
      mid = 0,
      power = 1,
      kind,
      tweak,
      count = detail ? 36 : 14,
    } = {},
  ) {
    const pos = [],
      index = [];
    const sp = (x) => Math.sign(x) * Math.abs(x) ** power;
    for (const [i, [y, rx, rz, x = 0, z = 0, arc = cut]] of rows.entries()) {
      for (let j = 0; j <= count; j++) {
        const u = (j / count) * 2 - 1,
          a = mid + arc * u,
          b = sp(Math.cos(a)),
          d = sp(Math.sin(a));
        const pt = [x + rx * b, y, z + rz * d];
        pos.push(...(tweak ? tweak(...pt, a, u, i, b, d) : pt));
        if (i && j) {
          const n = i * (count + 1) + j;
          index.push(n - count - 2, n - 1, n, n - count - 2, n, n - count - 1);
        }
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    if (cut === Math.PI) {
      const n = geo.attributes.normal;
      for (let i = 0; i < rows.length; i++) {
        const a = i * (count + 1),
          b = a + count,
          v = new T.Vector3()
            .fromBufferAttribute(n, a)
            .add(new T.Vector3().fromBufferAttribute(n, b))
            .normalize();
        for (const k of [a, b]) n.setXYZ(k, v.x, v.y, v.z);
      }
    }
    add(geo, c, kind);
  }
  function plate(c, points, z, depth, bevel = 0.08, front = false) {
    const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
    const round = detail && bevel > 0;
    const mesh = new T.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: round,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      steps: 1,
    });
    mesh.translate(0, 0, z - depth / 2);
    if (front) mesh.rotateY(Math.PI * 0.5);
    add(mesh, c);
  }
  function disc(c, x, y, z, r, depth, front = false, kind) {
    const g = new T.CylinderGeometry(r, r, depth, detail ? 24 : 10);
    if (front) g.rotateZ(-Math.PI / 2);
    else g.rotateX(Math.PI / 2);
    add(g.translate(x, y, z), c, kind);
  }
  function tube(c, points, r) {
    const line = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    add(new T.TubeGeometry(line, detail ? 18 : 7, r, detail ? 8 : 4, false), c);
  }
  function finish() {
    layers.forEach((g, i) => {
      if (!g.length) return;
      const mesh = new T.Mesh(mergeGeometries(g), [coating, glass, lamp][i]);
      mesh.castShadow = i === 0;
      mesh.receiveShadow = i === 0;
      parent.add(mesh);
    });
  }
  return { loft, plate, disc, tube, finish };
}

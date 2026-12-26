import * as T from "three";
import { halo, bridge } from "../engine/finish.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
// Extraction fan and armoured duct in the lower central shaft.
export function machinery(bay) {
  const room = new T.Group();
  room.position.set(1300, -722, -492);
  bay.add(room);
  const rotor = new T.Group();
  room.add(rotor);
  const steel = new T.MeshStandardMaterial({
    color: 0xa1b1b8,
    map: bridge,
    roughness: 0.68,
    metalness: 0.56,
    bumpMap: bridge,
    bumpScale: 0.34,
  });
  const rim = new T.MeshStandardMaterial({
    color: 0x778387,
    map: bridge,
    metalness: 0.42,
    roughness: 0.51,
  });
  const glass = new T.MeshBasicMaterial({ color: 0x427987 });
  function arc(r, inner, z, mat, angle = 0, size = 6.283) {
    const n = Math.max(9, Math.ceil(size * 17));
    const o = new T.Mesh(new T.RingGeometry(inner, r, n, 1, angle, size), mat);
    o.position.z = z;
    room.add(o);
  }
  arc(286, 0, -34, new T.MeshBasicMaterial({ color: 0x05131c }));
  arc(216, 112, -30, new T.MeshBasicMaterial({ color: 0x0b2533 }));
  for (let r = 120; r < 209; r += 11)
    arc(r, r - 2, -28, new T.MeshBasicMaterial({ color: 0x123142 }));
  arc(219, 201, -22, glass);
  const vanes = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 2 * Math.PI;
    const shape = new T.Shape();
    shape.moveTo(44, -10);
    shape.bezierCurveTo(104, -29, 161, -26, 226, 14);
    shape.lineTo(216, 61);
    shape.quadraticCurveTo(131, 1, 43, 9);
    const foil = new T.ExtrudeGeometry(shape, {
      depth: 7,
      steps: 1,
      bevelSegments: 1,
      bevelThickness: 2,
      bevelSize: 1,
      curveSegments: 7,
    });
    const tex = foil.attributes.uv;
    for (let j = 0; j < tex.count; j++)
      tex.setXY(
        j,
        (tex.getX(j) + 15) * 0.00393,
        0.247 - (tex.getY(j) + 42) * 0.0021,
      );
    foil.rotateX(-0.28);
    foil.rotateZ(a);
    vanes.push(foil);
    arc(286, 229, 33, rim, a, 0.38);
    arc(250, 246, 35, steel, a, 0.372);
    if (i % 2 === 1) {
      arc(276, 273, 35, glass, a + 0.095, 0.19);
      halo(
        room,
        274 * Math.cos(a + 0.19),
        -274 * Math.sin(a + 0.19),
        41,
        76,
        76,
        0x3eafff,
        0.48,
      );
    }
  }
  rotor.add(new T.Mesh(mergeGeometries(vanes), steel));
  arc(231, 217, 27, steel);
  arc(238, 232, 34, new T.MeshBasicMaterial({ color: 0x1e2c34 }));
  const guard = new T.MeshStandardMaterial({
    color: 0x18272f,
    metalness: 0.44,
    roughness: 0.6,
  });
  const screen = [];
  for (let rad = 80; rad <= 220; rad += 28) {
    screen.push(new T.TorusGeometry(rad, 1.34, 5, 96).translate(0, 0, 34));
  }
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    screen.push(
      new T.BoxGeometry(171, i % 3 === 0 ? 6.3 : 2, 6)
        .translate(144, 0, 33)
        .rotateZ(a),
    );
    screen.push(new T.BoxGeometry(44, 8, 7).translate(235, 0, 41).rotateZ(a));
  }
  room.add(new T.Mesh(mergeGeometries(screen), guard));
  const hub = new T.Mesh(new T.SphereGeometry(57, 36, 22), rim);
  rotor.add(hub);
  arc(59, 50, 45, guard);
  arc(47, 44, 48, steel);
  arc(35, 33, 49, glass);
  halo(room, 0, 0, 60, 258, 245, 0x2daeff, 0.27);
  return (t) => (rotor.rotation.z = -t * 0.73);
}
// Translucent exhaust, depth tested against walkways. UVs are in dock space.
export function atmosphere(bay) {
  const clock = { value: 0 };
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    uniforms: { clock },
    vertexShader: `varying vec2 world;void main(){world=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 world;uniform float clock;
  float noise(vec2 p){
    vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
    vec4 n=dot(i,vec2(29.,103.))+vec4(0.,29.,103.,132.);
    vec4 f=fract(sin(n)*43758.5);
    return mix(mix(f.x,f.y,u.x),mix(f.z,f.w,u.x),u.y);
  }
  void main(){
    vec2 p=world+vec2(1300.,-470.);
    float x=p.x-p.y*.48+clock*3.;
    float haze=noise(vec2(x*.008,clock*.13));
    float streak=noise(vec2(x*.044,clock*.08));
    float cloud=noise(p*vec2(.008,.015)-clock*vec2(.21,.17))*.58+
      .3*noise(p*vec2(.02,.04)-clock*vec2(.47,.37))+.12*noise(p*.07+clock*.4);
    float ray=(.24+.76*streak)*pow(haze,2.)*smoothstep(-1170.,-190.,p.y);
    float fog=smoothstep(.33,.9,cloud)*(.5+.5*pow(cos(p.y*.012),4.));
    vec3 cyan=vec3(.39,.71,1.);
    gl_FragColor=vec4(cyan,(.23*ray+.23*fog)*(.54+.46*smoothstep(0.,430.,min(p.x,2600.-p.x))));
  }`,
  });
  const mist = new T.Mesh(new T.PlaneGeometry(3400, 1730), material);
  mist.position.set(1300, -470, -91);
  bay.add(mist);
  // Wind blown ice crystals. One draw call for both sides of the action plane.
  const geo = new T.BufferGeometry(),
    pts = [];
  let seed = 127;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2300; i++)
    pts.push(rnd() * 3200, rnd() * 1600, rnd() * 600 - 380);
  geo.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
  const snowfall = new T.Points(
    geo,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { clock },
      blending: T.AdditiveBlending,
      vertexShader: `uniform float clock;varying float fog;
    void main(){
      vec3 p=position;
      float k=fract(p.z*58.17);float v=clock*(88.+k*161.);
      p.x=mod(p.x+v*.45+12.*sin(v*.025+p.z),3200.)-300.;
      p.y=mod(p.y-v,1600.)-1370.;
      fog=(.11+.42*k)*(.5+.5*sin(p.z+clock*2.7));
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      gl_PointSize=(2.7+4.*k)*1400./gl_Position.w;
    }`,
      fragmentShader: `varying float fog;
    void main(){vec2 xy=gl_PointCoord-.5;
      float r=length(vec2((xy.x-xy.y*.45)*2.5,xy.y));
      gl_FragColor=vec4(.64,.85,1.,fog*(1.-smoothstep(.04,.5,r)));}`,
    }),
  );
  snowfall.frustumCulled = false;
  bay.add(snowfall);
  return (t) => (clock.value = t);
}

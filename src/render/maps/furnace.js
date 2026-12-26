import * as T from "three";
import { halo } from "../engine/finish.js";

export function furnace({ bay, part, panel, pipe, beam }, signs) {
  const dark = 0x201a1a,
    steel = 0x593a2a;
  // A refractory wall, slag channels and stacked exhaust manifolds enclose
  // the mill at several different depths behind the fighting plane.
  part(1300, 490, -670, 4000, 1880, 100, dark);
  for (let i = -2; i < 14; i++) {
    const x = i * 220;
    for (let j = -1; j < 5; j++)
      panel(x, j * 302, -613, 216, 299, (i + j + 8) % 4, 0xab6443);
    part(x + 110, 520, -580, 28, 1920, 98, steel);
    for (let j = 0; j < 4; j++) part(x + 110, j * 330, -524, 41, 12, 43, dark);
  }
  for (const yy of [62, 398, 872, 1076]) {
    part(1300, yy, -453, 3300, 34, 72, dark);
    part(1300, yy - 17, -410, 3300, 5, 8, steel);
    for (let j = 0; j < 12; j++) {
      const x = j * 240;
      part(x, yy + 58, -441, 158, 12, 12, steel, 0.8);
      part(x, yy + 18, -412, 69, 3, 6, 0xff7c28, 0, true);
      halo(bay, x, yy + 23, -397, 400, 182, 0xff5818, 0.5);
    }
  }
  const time = { value: 0 },
    glows = [];
  const iron = new T.ShaderMaterial({
    uniforms: { time },
    vertexShader: `varying vec2 p;
    void main(){p=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 p; uniform float time;
    float hash(vec2 p){return fract(sin(dot(p,vec2(23.23,31.73)))*43758.54);}
    float noise(vec2 p){
      vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
    void main(){
      vec2 a=p*vec2(10.,4.)+vec2(sin(p.y*9.+time)*.14,time*2.);
      float stripe=sin(p.x*52.+.6*sin(time*3.+p.y*4.));
      float n=.5*noise(a)+.21*noise(a*3.1)+.09*noise(a*9.);
      float k=.18+.86*(1.-smoothstep(.19,.51,abs(p.x-.5)))+.11*stripe;
      k*=.7+.3*noise(vec2(p.x*45.,p.y*.9+time));
      vec3 c=mix(vec3(.085,.006,.003),vec3(.75,.097,.007),k);
      c+=vec3(.58,.43,.105)*pow(n*k*1.26,2.);
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,
  });
  for (const x of [529, 1300, 2071]) {
    const central = x === 1300,
      w = central ? 385 : 240,
      y = central ? 548 : 802;
    part(x, y - 121, -343, w + 44, 570, 145, dark);
    for (const s of [-1, 1]) {
      const xx = x + s * w * 0.5;
      for (let j = 0; j < 3; j++) {
        part(
          xx + 31 * j * s,
          499,
          -253,
          30,
          1600,
          30,
          j === 1 ? 0x9b4723 : steel,
          0,
          false,
          pipe,
        );
        for (let i = 0; i < 9; i++) {
          part(
            xx + 31 * j * s,
            50 + i * 130,
            -253,
            35,
            14,
            35,
            dark,
            0,
            false,
            pipe,
          );
          part(
            xx + 31 * j * s,
            55 + i * 130,
            -253,
            35,
            3,
            35,
            0xa78463,
            0,
            false,
            pipe,
          );
        }
      }
      part(xx, y, -209, 45, 343, 69, steel);
      panel(xx, y, -172, 42, 339, 3, 0xca8362);
      part(xx - s * 22, y - 45, -170, 3.5, 154, 3, 0xff922c, 0, true);
    }
    const pour = new T.Mesh(new T.PlaneGeometry(w - 44, 309), iron);
    pour.position.set(x, -y, -247);
    bay.add(pour);
    for (let i = -2; i <= 2; i++) {
      const xx = x + (i * (w - 44)) / 5;
      part(xx, y, -231, 7, 324, 20, dark);
      part(xx + 4, y, -225, 2, 314, 3, 0xd36521);
    }
    for (const dy of [-154, -88, 100, 154]) {
      part(x, y + dy, -196, w - 14, 19, 48, dark);
      part(x, y + dy + 9, -168, w - 14, 2.3, 4, 0xd56527);
    }
    for (let i = -1; i <= 1; i++)
      panel(
        x + i * w * 0.33,
        y - 227,
        -202,
        w * 0.33 - 3,
        131,
        i + 2,
        0xdc8a5a,
        0,
        true,
      );
    signs.paint(
      x,
      y - 222,
      -170,
      w * 0.63,
      64,
      central ? "ПЕЧЬ 12" : "F–12",
      "В Ы С О К А Я   Т °",
      "#ffc478",
      true,
    );
    signs.stripes(x, y - 162, -158, w - 20);
    glows.push(halo(bay, x, y, -149, w * 2, 620, 0xff420e, 0.5));
    halo(bay, x, y + 100, -129, w * 1.14, 174, 0xff912e, 0.57);
    beam(x, y + 161, -125, 0xff7822, 1.4);
  }
  const geo = new T.BufferGeometry(),
    pts = [];
  for (let i = 0; i < 2000; i++)
    pts.push(
      (i * 763.6) % 2800,
      (i * 503.2) % 1300,
      ((i * 271.31) % 165) - 155,
    );
  geo.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
  const ash = new T.Points(
    geo,
    new T.ShaderMaterial({
      uniforms: { time },
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: `uniform float time;varying float hot;
   void main(){
     vec3 p=position;
     float f=fract(p.z*215.4);
     p.y=mod(p.y+time*(45.+f*136.),1300.)-1210.;
     p.x+=sin(time*2.+p.z+p.y*.014)*19.;
     hot=.08+.59*f*pow(.5+.5*sin(p.z+time*3.),2.);
     gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
     gl_PointSize=3.+f*5.;
   }`,
      fragmentShader: `varying float hot;
   void main(){vec2 q=gl_PointCoord-.5;
   gl_FragColor=vec4(1.,.44,.09,hot*(1.-smoothstep(.02,.49,length(q*vec2(2.6,1.)))));}`,
    }),
  );
  ash.frustumCulled = false;
  bay.add(ash);
  return (t) => {
    time.value = t;
    glows.forEach(
      (g, i) =>
        (g.material.opacity =
          0.36 + 0.034 * Math.sin(t * 7 + i) + 0.021 * Math.sin(t * 17)),
    );
  };
}

import * as T from "three";
import { spark } from "../engine/finish.js";
import { floors, floorY } from "../../data/data.js";
const { cos, sin, abs, PI } = Math;
const shieldGeo = new T.SphereGeometry(42, 32, 18);
function barrier(color) {
  return new T.Mesh(
    shieldGeo,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: {
        tint: { value: new T.Color(color) },
        power: { value: 1 },
        incoming: { value: new T.Vector2() },
        broken: { value: 0 },
      },
      vertexShader:
        "varying vec3 norm;varying vec2 coord;void main(){norm=normalMatrix*normal;coord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec3 norm;varying vec2 coord;uniform vec3 tint;uniform float power;
uniform vec2 incoming;
uniform float broken;
void main(){vec2 p=coord*vec2(24.,12.);vec2 r=vec2(1.,1.732);
vec2 a=mod(p,r)-r*.5,b=mod(p-r*.5,r)-r*.5;
vec2 cell=abs(dot(a,a)<dot(b,b)?a:b);
float h=max(dot(cell,vec2(.5,.866)),cell.x);
vec3 n=normalize(norm);
float rim=pow(1.-abs(n.z),2.);
float edge=smoothstep(.435,.49,h);
float alpha=.033+rim*.88+edge*(.075+rim*.27);
vec3 light=tint;
if(dot(incoming,incoming)>.5){
  float facing=dot(n.xy,incoming);
  float arc=smoothstep(.12,.95,facing);
  float wave=1.-smoothstep(.015,.11,abs(facing-(.2+.8*power)));
  light=mix(tint,vec3(1.),.38*rim+.25*wave+.34*broken);
  alpha=arc*(.10+edge*.49+.45*wave+1.6*rim+.15*broken);
}
gl_FragColor=vec4(light,power*alpha);}`,
    }),
  );
}
export function defenses(root, enemy) {
  const bubble = barrier(enemy === 2 ? 0x49ff94 : enemy ? 0xff594a : 0x42caff);
  bubble.position.y = 32;
  bubble.scale.setScalar(1.43);
  root.add(bubble);
  const shield = barrier(enemy === 2 ? 0x49ff94 : enemy ? 0xff5842 : 0x42dbff);
  root.add(shield);
  shield.position.y = 34;
  const shadow = new T.Mesh(
    new T.PlaneGeometry(66, 39),
    new T.MeshBasicMaterial({
      color: 0x000000,
      map: spark,
      transparent: true,
      opacity: 0.99,
      depthWrite: false,
      side: T.DoubleSide,
    }),
  );
  shadow.material.userData.personal = true;
  shadow.rotation.x = -PI / 2;
  root.add(shadow);

  return (a, preview, fall) => {
    bubble.visible = !preview && !fall && a.sphere > 0;
    bubble.material.uniforms.power.value = 0.8;
    bubble.material.uniforms.incoming.value.set(cos(a.ang), -sin(a.ang));
    shield.visible = !preview && !fall && (a.inv > 0 || a.shieldFlash > 0);
    if (shield.visible) {
      const u = shield.material.uniforms;
      u.power.value = a.inv > 0 ? 0.6 : a.shieldFlash / 0.26;
      u.broken.value = +!!a.shieldBroken;
      if (a.inv > 0) u.incoming.value.set(0, 0);
      else u.incoming.value.set(cos(a.shieldAngle), sin(a.shieldAngle));
    }
    const support = (a.level?.floors ?? floors).find(
      (f) => a.x >= f[0] && a.x <= f[2] && abs(floorY(f, a.x) - a.y) < 3,
    );
    const slope = support
      ? ((support[1] - support[3]) / (support[2] - support[0])) * a.face
      : 0;
    shadow.visible = a.ground && !preview && !fall;
    shadow.position.y = 0.69;
    shadow.rotation.set(-PI / 2, 0, Math.atan(slope), "ZXY");
    return slope;
  };
}

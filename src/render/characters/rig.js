import * as T from "three";
import { spark } from "../engine/finish.js";
import { floors, floorY } from "../../data/data.js";
const { cos, sin, PI } = Math;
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
float alpha=.012+rim*.78+edge*(.033+rim*.16);
vec3 light=tint;
if(dot(incoming,incoming)>.5){
  float facing=dot(n.xy,incoming);
  float arc=smoothstep(.12,.95,facing);
  float wave=1.-smoothstep(.015,.11,abs(facing-(.2+.8*power)));
  light=mix(tint,vec3(1.),.38*rim+.25*wave+.34*broken);
  alpha=arc*(.035+edge*.32+.31*wave+1.22*rim+.1*broken);
}
gl_FragColor=vec4(light,min(.76,power*alpha));}`,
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
    // Project on the highest deck below the actor, including during jumps.
    // The projected shadow is in world space. Only the rig uses signed grade.
    shadow.visible = false;
    if (preview || fall) return 0;
    let support,
      distance = 140;
    for (const f of a.level?.floors ?? floors) {
      if (a.x < f[0] || a.x > f[2] || f[5] === "wall") continue;
      const gap = floorY(f, a.x) - a.y;
      if (gap >= -2 && gap < distance) {
        distance = gap;
        support = f;
      }
    }
    if (!support) return 0;
    const slope = (support[1] - support[3]) / (support[2] - support[0]);
    const height = Math.max(0, distance) / 140;
    shadow.visible = true;
    shadow.scale.setScalar(1 + height * 0.56);
    shadow.material.opacity = 0.94 * (1 - height) ** 2;
    shadow.position.y = 0.88 - distance;
    shadow.rotation.set(-PI / 2, 0, Math.atan(slope), "ZXY");
    return a.ground && distance < 3 ? slope * a.face : 0;
  };
}

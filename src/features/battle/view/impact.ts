import * as T from 'three';
import type { BattleEvent } from '../match/model';

export type ShockPainter = (events: readonly BattleEvent[]) => void;

// One transparent batch for all expanding shock fronts. Draw behind the
// characters so that a blast at point-blank range doesn't hide either fighter.
export function shockFronts(scene: T.Scene): ShockPainter {
  const count = 32;
  const geometry = new T.PlaneGeometry(2, 2);
  const phases = new T.InstancedBufferAttribute(new Float32Array(count * 2), 2);
  geometry.setAttribute('phase', phases);
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
    attribute vec2 phase;
    varying vec2 coord;
    varying vec2 data;
    void main(){
      data=phase;
      coord=uv*2.-1.;
      gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
    }`,
    fragmentShader: `
    varying vec2 coord;
    varying vec2 data;
    void main(){
      float t=data.x;
      vec2 p=coord;
      p.y-=.24*t;
      float a=atan(p.y,p.x)+data.y;
      float r=length(p);
      float progress=1.-exp(-9.*t);
      float fold=sin(7.*a+2.*t)*.071+sin(11.*a-4.*t)*.044+sin(19.*a+t)*.032;
      float radius=(.48+fold)*progress*(1.-t*.56);
      float rim=1.-smoothstep(radius-.024,radius+.016,r);
      float smoke=1.-smoothstep(.24,.79,t);
      float arc=1.-smoothstep(.003,.023,abs(r-.78*progress));
      float spike=pow(abs(cos(a*6.+sin(3.*a))),27.);
      float rays=1.-smoothstep(.1,.17,r-.5*progress*spike);
      float heat=1.-smoothstep(.04,.44,t);
      vec3 soot=mix(vec3(.13,.14,.22),vec3(.39,.33,.41),smoothstep(.08,.15,radius-r));
      vec3 fire=mix(vec3(1.,.24,.053),vec3(1.,.86,.39),smoothstep(.01,.12,radius-r));
      vec3 color=mix(soot,fire,heat);
      float alpha=.78*rim*smoke;
      float spark=max(arc*(.54+.46*sin(8.*a)),rays)*heat;
      color=mix(color,vec3(1.,.92,.68),spark);
      gl_FragColor=vec4(color,max(alpha,spark));
    }`,
  });
  const batch = new T.InstancedMesh(geometry, material, count);
  scene.add(batch);
  batch.frustumCulled = false;
  batch.renderOrder = -2;
  const transform = new T.Object3D();
  return (events) => {
    batch.count = 0;
    for (const e of events) {
      if (e.type !== 'burst' || e.age > 0.79) continue;
      if (batch.count === count) break;
      const size = 120 * (e.scale ?? 1);
      transform.position.set(e.x, -e.y, -21);
      transform.scale.set(size, size, 1);
      transform.updateMatrix();
      phases.setXY(batch.count, e.age, e.x * 0.14 + e.y * 0.1);
      batch.setMatrixAt(batch.count++, transform.matrix);
    }
    if (batch.count) phases.needsUpdate = batch.instanceMatrix.needsUpdate = true;
  };
}

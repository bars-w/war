import * as T from 'three';
import type { TrailWeapon } from './types';

// Sweep the actual blade between the guard and the tip. Samples use the
// metrical frame of the arm solver, so turning a model never stretches the arc.
export function bladeTrail(stage: T.Object3D) {
  const capacity = 24,
    lifetime = 0.122;
  const history = Array.from({ length: capacity }, () => ({
    base: new T.Vector3(),
    tip: new T.Vector3(),
    time: 0,
  }));
  const geo = new T.BufferGeometry();
  const positions = new T.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(T.DynamicDrawUsage);
  const coords = new T.BufferAttribute(new Float32Array(capacity * 4), 2).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('position', positions);
  geo.setAttribute('uv', coords);
  const indices: number[] = [];
  for (let j = 2; j < 2 * capacity; j += 2) indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
  geo.setIndex(indices);
  const uniforms = { tint: { value: new T.Color() } };
  const mat = new T.ShaderMaterial({
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    blending: T.AdditiveBlending,
    uniforms,
    vertexShader: `varying vec2 v;
      void main(){v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 v;uniform vec3 tint;
      void main(){
        float edge=smoothstep(.86,1.,v.x);
        float line=1.-smoothstep(.0,.017,abs(v.x-.78));
        vec3 color=mix(tint,vec3(1.),edge*.8);
        float a=(edge+.44*v.x*v.x+.38*line)*v.y*v.y;
        gl_FragColor=vec4(color,a);
      }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  stage.add(mesh);
  let count = 0,
    last: TrailWeapon | null | undefined;
  return (weapon: TrailWeapon | null, time: number, remaining: number, reset: boolean): void => {
    if (reset || last !== weapon) count = 0;
    last = weapon;
    for (
      let recent = history[count - 1];
      count && recent && time - recent.time > lifetime;
      recent = history[count - 1]
    )
      count--;
    const newest = history[0];
    if (
      weapon &&
      weapon.tip &&
      remaining > 0.075 &&
      remaining < 0.34 &&
      (!count || (newest !== undefined && time > newest.time))
    ) {
      const sample = history.pop();
      if (sample) {
        sample.time = time;
        weapon.tip.getWorldPosition(sample.tip);
        sample.base.copy(weapon.scene.position).lerp(sample.tip, 0.38);
        history.unshift(sample);
        count = Math.min(count + 1, capacity);
      }
    }
    mesh.visible = count > 1;
    if (!mesh.visible || !weapon) return;
    uniforms.tint.value.set(weapon.item.colors[2] ?? 0x71dcff);
    for (let i = 0; i < count; i++) {
      const entry = history[i];
      if (!entry) break;
      const { tip, base, time: stamp } = entry,
        fade = 1 - (time - stamp) / lifetime;
      positions.setXYZ(2 * i, base.x, base.y, base.z);
      positions.setXYZ(2 * i + 1, tip.x, tip.y, tip.z);
      coords.setXY(2 * i, 0, fade);
      coords.setXY(2 * i + 1, 1, fade);
    }
    geo.setDrawRange(0, 6 * (count - 1));
    positions.needsUpdate = coords.needsUpdate = true;
  };
}

import * as T from "three";

// Sweep the actual blade between the guard and the tip. Samples use the
// metrical frame of the arm solver, so turning a model never stretches the arc.
export function bladeTrail(stage) {
  const capacity = 24,
    lifetime = 0.122;
  const history = Array.from({ length: capacity }, () => ({
    base: new T.Vector3(),
    tip: new T.Vector3(),
    time: 0,
  }));
  const geo = new T.BufferGeometry();
  const positions = new T.BufferAttribute(
    new Float32Array(capacity * 6),
    3,
  ).setUsage(T.DynamicDrawUsage);
  const coords = new T.BufferAttribute(
    new Float32Array(capacity * 4),
    2,
  ).setUsage(T.DynamicDrawUsage);
  geo.setAttribute("position", positions);
  geo.setAttribute("uv", coords);
  const indices = [];
  for (let j = 2; j < 2 * capacity; j += 2)
    indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
  geo.setIndex(indices);
  const mat = new T.ShaderMaterial({
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    blending: T.AdditiveBlending,
    uniforms: { tint: { value: new T.Color() } },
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
    last;
  return (weapon, time, remaining, reset) => {
    if (reset || last !== weapon) count = 0;
    last = weapon;
    while (count && time - history[count - 1].time > lifetime) count--;
    if (
      weapon &&
      remaining > 0.075 &&
      remaining < 0.34 &&
      (!count || time > history[0].time)
    ) {
      const sample = history.pop();
      sample.time = time;
      weapon.tip.getWorldPosition(sample.tip);
      sample.base.copy(weapon.scene.position).lerp(sample.tip, 0.38);
      history.unshift(sample);
      count = Math.min(count + 1, capacity);
    }
    mesh.visible = count > 1;
    if (!mesh.visible) return;
    mat.uniforms.tint.value.set(weapon.item.colors[2] ?? 0x71dcff);
    for (let i = 0; i < count; i++) {
      const { tip, base, time: stamp } = history[i],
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

import * as T from 'three';
import { isMesh } from './types';

type SeriesRow = readonly [
  ambient: number,
  rim: number,
  spec: number,
  gloss: number,
  weave: number,
  face: number,
];
const series: Readonly<Record<string, SeriesRow>> = {
  // ambient, rim, gloss, power, fiber, face
  skin: [0.405, 0.54, 0.087, 26, 0, 0],
  face: [0.666, 0.29, 0.042, 19, 0, 1],
  hair: [0.34, 0.73, 0.11, 58, 0, 0],
  metal: [0.28, 0.97, 1.08, 81, 0, 0],
  leather: [0.28, 0.31, 0.225, 67, 0, 0],
  trim: [0.34, 0.4, 0.06, 36, 0, 0],
  cloth: [0.39, 0.31, 0.041, 18, 1, 0],
  jersey: [0.47, 0.36, 0.069, 26, 1, 0],
  nylon: [0.31, 0.43, 0.14, 65, 1, 0],
  satin: [0.42, 0.49, 0.16, 39, 1, 0],
  hose: [0.34, 0.24, 0.055, 20, 1, 0],
  rubber: [0.36, 0.24, 0.072, 28, 0, 0],
  lacquer: [0.33, 0.68, 0.5, 103, 0, 0],
  liner: [1, 0, 0, 14, 0, 1],
  eyes: [1, 0, 0, 13, 0, 1],
  glint: [1.32, 0, 0, 1, 0, 1],
};
export function shade(model: T.Object3D): void {
  const cache = new Map<string, T.Material>();
  model.traverse((o) => {
    if (!isMesh(o)) return;
    o.frustumCulled = false;
    const name = Array.isArray(o.material) ? undefined : o.material.name;
    if (name === 'brass') {
      o.material = new T.MeshBasicMaterial({ name: 'brass', color: 0xe9b370 });
      return;
    }
    if (name === undefined) throw Error('Missing material ' + name);
    const cached = cache.get(name);
    if (cached !== undefined) {
      o.material = cached;
      return;
    }
    if (name === 'lens') {
      const lens = new T.MeshBasicMaterial({
        color: 0x9bdcff,
        side: T.DoubleSide,
        transparent: true,
        opacity: 0.085,
        depthWrite: false,
        forceSinglePass: true,
      });
      o.material = lens;
      cache.set(name, lens);
      return;
    }
    const meta = series[name];
    if (!meta) throw Error('Missing material ' + name);
    const [ambientValue, rimValue, specValue, glossValue, weaveValue, faceValue] = meta;
    const ambient = ambientValue.toFixed(3);
    const rim = rimValue.toFixed(3);
    const spec = specValue.toFixed(3);
    const gloss = glossValue.toFixed(3);
    const weave = weaveValue.toFixed(3);
    const face = faceValue.toFixed(3);
    const mat = new T.MeshStandardMaterial({
      name,
      vertexColors: true,
      side: T.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying vec3 rest; varying vec2 worldXY;\n' +
        shader.vertexShader
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\n worldXY=(modelMatrix * vec4(transformed,1.)).xy;',
          )
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nrest=position;');
      shader.fragmentShader =
        'varying vec3 rest; varying vec2 worldXY;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
    vec3 n=normal;
    vec3 v=normalize(vViewPosition);
    vec3 key=normalize(vec3(-.51,.79,.64));
    float ndv=clamp(dot(n,v),0.,1.);
    float d=dot(n,key);
    // Widen the ink and light transitions when a facet approaches one pixel.
    float aa=clamp(fwidth(d)*.48,.028,.22);
    float band=smoothstep(.04-aa,.11+aa,d);
    float kd=.56*band+.27*max(d,0.)+.17*smoothstep(.62-aa,.72+aa,d);
    vec3 base=diffuseColor.rgb;
    vec3 cool=vec3(.69,.75,1.12)*${ambient};
    vec3 lit=base*mix(cool,vec3(1.13,1.035,.97),kd);
    lit+=base*vec3(.12,.13,.19)*smoothstep(-.4,.85,n.z);
    ${name === 'skin' || name === 'face' ? 'lit+=base*vec3(.085,.044,.038)+vec3(.092,.014,.006)*(1.-kd);' : ''}
    vec3 r=reflect(-v,n);
    float shine=max(dot(n,normalize(key+v)),0.);
    float rough=clamp(fwidth(shine)*8.,0.,1.);
    float hi=pow(shine,${gloss}*(1.-rough*.5));
    float strip=smoothstep(.58,.85,r.y)-smoothstep(.85,1.,r.y);
    lit+=${spec}*vec3(1.,.945,.84)*(.7*hi+.19*strip)*(1.-rough*.59);
    ${name === 'metal' ? 'lit+=vec3(.05,.085,.136)*smoothstep(.32,.68,r.y)+vec3(.055,.032,.018)*(1.-smoothstep(-.72,-.3,r.y));' : ''}
    ${name === 'hair' ? 'lit+=mix(vec3(.053,.038,.08),base,.34)*(1.-smoothstep(.05,.18+aa,abs(r.y-.29)))*band;' : ''}
    ${weave === '1.000' ? 'vec3 tex=rest*7800.;float fade=1.-smoothstep(.75,6.,length(fwidth(tex)));lit*=1.+fade*.105*sin(tex.y+tex.x+tex.z)*sin(tex.y-tex.x-tex.z);' : ''}
    // Warm sky on the key side and a cool edge from the hangar floodlights.
    float silhouette=1.-smoothstep(.1,.55,ndv);
    float edge=silhouette*smoothstep(-.55,.46,n.y+.36*abs(n.x));
    lit+=${rim}*edge*mix(vec3(.55,.225,.08),vec3(.14,.41,.69),smoothstep(-.5,.4,n.x));
    lit*=mix(1.-.44*(1.-${face}),1.,smoothstep(.02,.16,ndv));
    ${['liner', 'eyes', 'glint'].includes(name) ? 'lit=base*' + ambient + ';' : ''}
    // Reflected light in the arena. The showroom lies above the first deck.
    float field=smoothstep(50.,180.,-worldXY.y);
    float amber=smoothstep(2520.,3090.,worldXY.x);
    vec3 bounce=mix(vec3(.08,.38,.53),vec3(.62,.24,.055),amber);
    float fresnel=1.-smoothstep(.0,.38,ndv);
    lit+=field*(.075*base+.53*edge)*bounce;
    lit=mix(lit,vec3(.008,.015,.045),field*.58*fresnel);
    outgoingLight=lit;
    #include <opaque_fragment>
   `,
        );
    };
    mat.customProgramCacheKey = () => name;
    cache.set(name, mat);
    o.material = mat;
  });
}

import * as T from "three";
const series = {
  // ambient, rim, gloss, power, fiber, face
  skin: [0.405, 0.54, 0.087, 26, 0, 0],
  face: [0.666, 0.29, 0.042, 19, 0, 1],
  hair: [0.34, 0.73, 0.11, 58, 0, 0],
  metal: [0.28, 0.97, 1.08, 81, 0, 0],
  leather: [0.28, 0.31, 0.225, 67, 0, 0],
  trim: [0.34, 0.4, 0.06, 36, 0, 0],
  cloth: [0.39, 0.31, 0.041, 18, 1, 0],
  jersey: [0.47, 0.36, 0.069, 26, 1, 0],
  nylon: [0.31, 0.53, 0.28, 65, 1, 0],
  satin: [0.42, 0.51, 0.21, 39, 1, 0],
  hose: [0.34, 0.24, 0.055, 20, 1, 0],
  rubber: [0.36, 0.24, 0.072, 28, 0, 0],
  lacquer: [0.33, 0.68, 0.5, 103, 0, 0],
  liner: [1, 0, 0, 14, 0, 1],
  eyes: [1, 0, 0, 13, 0, 1],
  glint: [1.32, 0, 0, 1, 0, 1],
};
export function shade(model) {
  let cache = new Map();
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    const name = o.material.name;
    if (name === "brass") {
      o.material = new T.MeshBasicMaterial({ name: "brass", color: 0xe9b370 });
      return;
    }
    if (cache.has(name)) {
      o.material = cache.get(name);
      return;
    }
    if (name === "lens") {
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
    let meta = series[name];
    if (!meta) throw Error("Missing material " + name);
    let [ambient, rim, spec, gloss, weave, face] = meta.map((v) =>
      v.toFixed(3),
    );
    let mat = new T.MeshStandardMaterial({
      name,
      vertexColors: true,
      side: T.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        "varying vec3 rest;\n" +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nrest=position;",
        );
      shader.fragmentShader =
        "varying vec3 rest;\n" +
        shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `
    vec3 n=normal;
    vec3 v=normalize(vViewPosition);
    vec3 key=normalize(vec3(-.49,.78,.62));
    vec3 l=normalize(vec3(.58,.42,-.75));
    float ndv=clamp(dot(n,v),0.,1.);
    float d=dot(n,key);
    float kd=mix(smoothstep(-.28,.26,d),max(d,0.),.57);
    float amb=${ambient};
    vec3 base=diffuseColor.rgb;
    float fill=0.07+0.93*smoothstep(-.41,.63,dot(n,normalize(vec3(.4,.1,1.))));
    vec3 sky=vec3(.872,.832,.998)+n.y*vec3(.042,.083,.045);
    vec3 lit=base*(amb*sky+(1.-amb)*(vec3(1.,.945,.854)*kd*1.04+fill*vec3(.27,.275,.311)+vec3(.074,.042,.062)));
    ${name === "skin" || name === "face" ? "lit+=base*vec3(.042,.066,.029)+vec3(.055,.014,.009)*(1.-kd);" : ""}
    ${["liner", "eyes", "glint"].includes(name) ? "lit=base*amb;" : ""}
    float fres=pow(1.-ndv,3.);
    float rim=(.58*pow(max(0.,dot(n,l)),2.)+.56*fres*smoothstep(-.67,.24,n.y)) * ${rim};
    lit+=rim*(vec3(.55,.53,.74)+.28*base);
    lit+=${rim}*pow(max(0.,dot(n,normalize(vec3(-.8,.12,-.56)))),2.)*vec3(.34,.58,.86);
    float hi=pow(max(0.,dot(n,normalize(key+v))),${gloss});
    vec3 r=reflect(-v,n);
    float strip=pow(max(0.,dot(r,normalize(vec3(.98,.17,.23)))),8.)*smoothstep(.62,.95,1.-abs(r.y-.13))+.7*smoothstep(.86,.99,r.y+.09*r.x);
    lit+=${spec}*(hi*.83+strip*.54+fres*.28)*vec3(1.,.95,1.);
    ${name === "metal" ? "lit+=.35*smoothstep(.48,.53,r.y)*(.24+.76*smoothstep(.84,.9,r.y))+.21*(1.-smoothstep(-.58,-.54,r.y));" : ""}
    ${name === "hair" ? "lit+=vec3(.051,.055,.091)*exp(-pow(abs((r.y-.24)*4.),2.));" : ""}
    ${weave === "1.000" ? "vec3 tex=rest*7800.;float fade=1.-smoothstep(.75,6.,length(fwidth(tex)));lit*=1.+fade*.105*sin(tex.y+tex.x+tex.z)*sin(tex.y-tex.x-tex.z);" : ""}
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

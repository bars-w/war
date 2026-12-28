import { cast } from '../features/roster/cast';
import { studioFighter } from '../features/roster/view/fighter';
import { maintenanceBay } from '../features/hangar/view/bay';
import { quality } from '../render/engine/quality';
import { disposeRoom } from '../render/engine/dispose';
import { platform } from '../features/hangar/view/platform';
import { inspection } from '../features/hangar/view/inspection';
import * as T from 'three';
import type { Fighter, MatchState, RobotKind } from '../features/battle/match/model';
import type { ViewCombat, ViewDraw, ViewOptions, ViewState } from './GameView.types';

type StudioRig = ReturnType<typeof studioFighter>;

/** Visual appearance fields shared by combatants and hangar option snapshots. */
interface WeaponVisualSource {
  readonly wristId?: number;
  readonly models?: readonly number[] | null;
  readonly gear?: Readonly<Record<string, number>> | null;
  readonly robot?: string;
  readonly r?: number;
}

/** Minimal rig surface used while posing fighters and anchoring muzzle effects. */
interface FighterRig {
  readonly root: T.Group;
  pose(actor: Fighter, time: number): number | undefined;
  readonly muzzlePosition?: () => T.Vector3 | null | undefined;
}

interface PoolEntry extends FighterRig {
  readonly h: number;
  readonly main: number;
  readonly weapons: string;
  readonly style: number | undefined;
}

interface PreparedCombat {
  readonly droid: ViewCombat['droid'];
  readonly turn: ReturnType<ViewCombat['arena']>;
  readonly paint: ReturnType<ViewCombat['effects']>;
  readonly drawBeacons: ReturnType<ViewCombat['beacons']>;
}

interface MaterialOwner {
  readonly material?: T.Material | T.Material[];
}

function isSkinnedMesh(object: T.Object3D): object is T.SkinnedMesh {
  return 'isSkinnedMesh' in object && object.isSkinnedMesh === true;
}

function isMesh(object: T.Object3D): object is T.Mesh {
  return 'isMesh' in object && object.isMesh === true;
}

function isSprite(object: T.Object3D): object is T.Sprite {
  return 'isSprite' in object && object.isSprite === true;
}

function hasMaterial(object: T.Object3D): object is T.Object3D & MaterialOwner {
  return 'material' in object;
}

function isShaderMaterial(material: T.Material): material is T.ShaderMaterial {
  return 'isShaderMaterial' in material && material.isShaderMaterial === true;
}

function isLight(object: T.Object3D): object is T.Light {
  return 'isLight' in object && object.isLight === true;
}

function isMatchState(state: ViewState): state is MatchState {
  return (
    state.P !== undefined &&
    state.B !== undefined &&
    state.F !== undefined &&
    state.events !== undefined &&
    state.devices !== undefined &&
    state.p !== undefined &&
    state.level !== undefined &&
    state.control !== undefined &&
    state.zoom !== undefined &&
    state.X !== undefined &&
    state.Y !== undefined &&
    state.shake !== undefined
  );
}

function requireMatchState(state: ViewState): MatchState {
  if (!isMatchState(state)) throw new Error('Combat frames require a match state');
  return state;
}

function ecoQualitySelected(): boolean {
  const control = document.getElementById('quality');
  return control instanceof HTMLSelectElement && control.value === 'eco';
}

function cameraShakeEnabled(): boolean {
  const control = document.getElementById('shake');
  return !(control instanceof HTMLInputElement) || control.checked;
}

function droidRig(create: ViewCombat['droid'], scene: T.Scene, kind: RobotKind): FighterRig {
  const rig = create(scene, kind);
  return {
    root: rig.root,
    pose(actor, time) {
      rig.pose(actor, time);
      return undefined;
    },
  };
}

const weaponsKey = (a: WeaponVisualSource): string =>
  [
    cast.skin,
    a.wristId,
    ...(a.models ?? []),
    ...[120, 130, 140, 150, 168, 169, 180, 190, 51].map((k) => a.gear?.['s' + k]),
    a.robot,
    a.r,
  ].join('_');

/** Dispose cached rigs beyond the limit, skipping every rig still on screen. */
function evict<T extends { root: T.Object3D }>(
  cache: Map<string, T>,
  limit: number,
  live: readonly T[],
): void {
  if (cache.size <= limit) return;
  for (const [id, entry] of cache) {
    if (live.includes(entry)) continue;
    entry.root.removeFromParent();
    entry.root.traverse((node) => {
      if (isSkinnedMesh(node)) node.skeleton.dispose();
      if (
        isMesh(node) &&
        !isSprite(node) &&
        !node.geometry.userData.studio &&
        node.geometry.type !== 'SphereGeometry'
      )
        node.geometry.dispose();
      if (isSprite(node)) {
        node.material.dispose();
        return;
      }
      if (!hasMaterial(node)) return;
      const material = node.material;
      if (material === undefined || Array.isArray(material)) return;
      const flags: Readonly<Record<string, unknown>> = material.userData;
      if ((isShaderMaterial(material) && !flags.shared) || Boolean(flags.personal)) material.dispose();
    });
    cache.delete(id);
    break;
  }
}

export function light(scene: T.Scene, hero = false): (x: number, y: number) => void {
  if (hero) {
    const fill = new T.DirectionalLight(0xfff1de, 1.46);
    fill.position.set(-1.6, 1.1, 3.8);
    scene.add(fill);
  }
  scene.add(new T.HemisphereLight(0xc0daff, 0x667382, 1.13));
  const [keySpec, ...supportingSpecs] = [
    [-3, 5, 3, 0xfff6df, 3.85],
    [2, 1, -2, 0x65ceff, 6],
    [-3, 0.7, -4, 0xff9635, 4],
    [3, 0.12, 1, 0x8ac5ff, 0.67],
  ] as const;
  const key = new T.DirectionalLight(keySpec[3], keySpec[4]);
  key.position.set(keySpec[0], keySpec[1], keySpec[2]);
  key.castShadow = true;
  scene.add(key.target);
  const size = hero ? 52 : 640;
  Object.assign(key.shadow.camera, {
    left: -size,
    right: size,
    bottom: -size,
    top: size,
    near: 1,
    far: size * 5,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.00015;
  key.shadow.normalBias = hero ? 0.061 : 0.62;
  key.shadow.radius = 2;
  scene.add(key);
  for (const [x, y, z, c, n] of supportingSpecs) {
    const l = new T.DirectionalLight(c, n);
    l.position.set(x, y, z);
    scene.add(l);
  }
  return (x, y) => {
    const s = hero ? 22 : 256;
    key.position.set(x - s * 3, y + s * 5, s * 3);
    key.target.position.set(x, y, 0);
  };
}

export function createView(canvas: HTMLCanvasElement): ViewDraw {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  const context = renderer.getContext();
  const debugInfo = context.getExtension('WEBGL_debug_renderer_info');
  const rendererName: unknown = context.getParameter(debugInfo?.UNMASKED_RENDERER_WEBGL || context.RENDERER);
  const fallback = /SwiftShader|llvmpipe/.test(String(rendererName));
  const resolution = fallback
    ? 1280
    : Math.min(2240, Math.max(1600, Math.round((window.innerWidth * window.devicePixelRatio) / 16) * 16));
  renderer.setSize(resolution, (resolution * 9) / 16, false);
  renderer.autoClear = false;
  const scale = quality(renderer, fallback, resolution);
  const scene = new T.Scene(),
    preview = new T.Scene();
  scene.background = new T.Color(0x84aabc);
  scene.fog = new T.Fog(0x387198, 1400, 2470);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  light(preview, true)(0, 35);
  const moveLight = light(scene);
  const depth = 1400,
    camera = new T.PerspectiveCamera((2 * Math.atan(360 / depth) * 180) / Math.PI, 16 / 9, 5, 4500);
  const portrait = new T.PerspectiveCamera(32, 16 / 9, 2, 500);
  portrait.position.set(-23, 45, 98);
  const bay = maintenanceBay();
  const inspect = inspection();
  const stage = platform(preview);
  const models = new Map<string, StudioRig>();
  let actors: PoolEntry[] = [];
  const pool = new Map<string, PoolEntry>();
  let prepared: PreparedCombat | undefined;
  let disposed = false;

  function prepare(combat: ViewCombat): void {
    if (disposed) throw new Error('Cannot prepare a disposed view');
    if (prepared) return;
    const droid = combat.droid;
    const turn = combat.arena(scene);
    const paint = combat.effects(scene);
    const drawBeacons = combat.beacons(scene);
    prepared = { droid, turn, paint, drawBeacons };
    scene.traverse((obj) => {
      if (isLight(obj)) obj.layers.enable(1);
    });
  }

  function requirePrepared(): PreparedCombat {
    if (!prepared) throw new Error('View.prepare must be called before drawing a match');
    return prepared;
  }

  function draw(
    state: ViewState,
    time: number,
    selection: number | null,
    options: ViewOptions = {},
  ): number | undefined {
    if (disposed) throw new Error('Cannot draw a disposed view');
    const menu = selection !== null;
    const session = menu ? undefined : { state: requireMatchState(state), battle: requirePrepared() };
    let X = session?.state.X ?? 0;
    let Y = session?.state.Y ?? 0;
    let shake = session?.state.shake ?? 0;
    if (!cameraShakeEnabled()) shake = 0;
    scale(menu, time);
    renderer.shadowMap.enabled = !fallback && !ecoQualitySelected();
    if (session) session.battle.turn(time, false, session.state.level, session.state);
    let zoom = 1.36;
    if (session) zoom = session.state.zoom;
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    if (menu) {
      X = 620 + Math.sin(time * 0.12) * 100;
      Y = 326;
      shake = 0;
    }
    // Elevated off-axis camera keeps the combat plane and pointer in exact register.
    const raised = menu ? 0 : 210;
    const projection = camera.projectionMatrix.elements;
    const focalLength = projection[5];
    if (focalLength === undefined) throw new Error('Camera projection matrix is incomplete');
    projection[9] = (-raised * focalLength) / depth;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    moveLight(X + 640 / zoom, -Y - 360 / zoom);
    camera.position.set(
      X + 640 / zoom + shake * (Math.random() - 0.5),
      -Y - 360 / zoom + raised + shake * (Math.random() - 0.5),
      depth,
    );
    if (
      session &&
      (actors.length !== session.state.P.length ||
        session.state.P.some(
          (a, i) =>
            actors[i]?.weapons !== weaponsKey(a) || actors[i]?.h !== a.h || actors[i]?.main !== a.main,
        ) ||
        actors[0]?.style !== session.state.P[0]?.bonus?.style)
    ) {
      actors.forEach((a) => scene.remove(a.root));
      actors = session.state.P.map((a) => {
        const key = weaponsKey(a) + '-' + a.r + '-' + a.i + '-' + a.h + '-' + a.main + '-' + a.bonus?.style;
        let rig = pool.get(key);
        if (!rig) {
          const actorRig: FighterRig = a.robot
            ? droidRig(session.battle.droid, scene, a.robot)
            : studioFighter(scene, a.h, a.r, false, a);
          rig = {
            ...actorRig,
            h: a.h,
            main: a.main,
            weapons: weaponsKey(a),
            style: a.bonus?.style,
          };
          pool.set(key, rig);
        }
        scene.add(rig.root);
        return rig;
      });
    }
    evict(pool, 12, actors);

    const pilots = state.P ?? [];
    let stride: number | undefined;
    actors.forEach((rig, i) => {
      const a = pilots[i];
      if (
        a === undefined ||
        menu ||
        a.x + 160 < X ||
        a.x - 160 > X + 1280 / zoom ||
        a.y + 150 < Y ||
        a.y - 210 > Y + 720 / zoom
      )
        rig.root.visible = false;
      else {
        const phase = rig.pose(a, time);
        if (session && a === session.state.p) stride = phase;
      }
    });
    if (session) {
      session.battle.drawBeacons(session.state.control, time);
      session.battle.paint(session.state, false, actors);
    }
    renderer.clear();
    if (menu) bay(renderer, time, options.center);
    else renderer.render(scene, camera);

    if (selection !== null) {
      const id = weaponsKey(options) + '-' + selection + '-' + options.main + '-' + options.bonus?.style;
      let model = models.get(id);
      if (!model) {
        // Neutral faction 0 is the numeric equivalent of the legacy preview flag.
        model = studioFighter(preview, selection, 0, true, options);
        models.set(id, model);
      }
      evict(models, 4, [model]);
      for (const [key, m] of models) m.root.visible = id === key;
      const pose = inspect(selection, time, portrait, options);
      stage(pose);
      model.pose(pose, time);
      renderer.clearDepth();
      renderer.render(preview, portrait);
    }
    return stride;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    disposeRoom(scene);
    disposeRoom(preview);
    scene.clear();
    preview.clear();
    actors = [];
    pool.clear();
    models.clear();
    prepared = undefined;
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return Object.assign(draw, { prepare, dispose });
}

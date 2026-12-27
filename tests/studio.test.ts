import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Group, Vector3 } from 'three';
import type { Mesh, Object3D, SkinnedMesh } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { normalizeGlb } from '../src/assets/glb';
import { firing, showcase } from '../src/features/hangar/view/showcase';
import { bladeTrail } from '../src/features/roster/view/sweep';
import { weapons, weaponSlot, playable } from '../src/features/arsenal/arsenal';
import { catalog } from '../src/features/catalog/catalog.data';
import { slots, weaponItem } from '../src/features/roster/cast';
import { expression, incline, response } from '../src/features/roster/view/response';
import { linkage, upper, lower } from '../src/features/roster/view/stride';
import { actionTrack, motion, clipTime } from '../src/features/roster/view/animation';
import { fit, fitCuff, sampler, displayBody } from '../src/features/roster/view/fitting';
import { reloadPose, bladeMotion } from '../src/features/roster/motion';
import type { ClipState, MotionState, StudioActor } from '../src/features/roster/view/types';
import type { CatalogEntry } from '../src/features/catalog/catalog.types';
import { at, must } from './helpers/runtime';

async function load(id: string): Promise<GLTF> {
  const buf = gunzipSync(readFileSync('public/assets/models/' + id + '.glb.gz'));
  const normalized = normalizeGlb(buf);
  return new GLTFLoader().parseAsync(new Uint8Array(normalized).buffer, '');
}

function isSkinnedMesh(object: Object3D): object is SkinnedMesh {
  return 'isSkinnedMesh' in object && object.isSkinnedMesh === true;
}

function isMeshObject(object: Object3D): object is Mesh {
  return 'isMesh' in object && object.isMesh === true;
}

test('all playable equipment maps to Studio weapons with both thumbnail finishes', () => {
  const models = new Set<string>();
  for (const spec of weapons.filter((w) => playable(w.TypeId))) {
    const item = weaponItem(weaponSlot(spec), spec);
    assert.ok(item?.skin, spec.TypeId.toString());
    models.add(item.id);
  }
  assert.equal(models.size, 17);
  for (const id of models)
    for (const finish of ['', '_Skin']) {
      assert.equal(
        readFileSync('public/assets/icons/' + id + finish + '.png')
          .subarray(1, 4)
          .toString(),
        'PNG',
      );
    }
});

test('in-game and hangar rigs have movement clips and hold every Studio weapon', async () => {
  const props: { item: CatalogEntry; scene: Object3D }[] = [];
  for (const item of catalog.slice(0, 17))
    for (const suffix of ['', '_Skin']) {
      const { scene } = await load(item.id + suffix);
      props.push({ item, scene });
    }
  for (const [h, name] of slots.entries())
    for (const lod of ['_Distance', '_Lite']) {
      const hero = await load(name + lod);
      const { nodes, sample } = sampler(hero);
      displayBody(hero.scene);
      assert.ok(nodes.WristModule);
      const standing = { h, ground: true, u: 0, v: 0, phase: 1, face: 1 };
      const states: Partial<MotionState>[] = [
        {},
        { dead: 3 },
        { snare: 0.2 },
        { stun: 0.3 },
        { u: 300 },
        { u: -300 },
        { crouch: 1 },
        { crouch: 1, u: 80 },
        { land: 0.14 },
        { land: 0.2, impact: 1 },
        { ground: false, v: 5 },
        { ground: false, v: -5 },
        { ground: false, v: -720, airTime: 0.05 },
        { ground: false, jet: true },
        { ground: false, jet: true, v: -310 },
        { ground: false, jet: true, u: -300 },
        { ground: false, jet: true, u: 300 },
        { ground: false, wall: true },
        { ground: false, flip: 0.2 },
        { ground: false, kickOff: 0.12 },
        ...Array.from({ length: 8 }, (_, j) => ({
          ground: false,
          dash: 0.1,
          du: Math.cos((j * Math.PI) / 4),
          dv: Math.sin((j * Math.PI) / 4),
        })),
      ];
      for (const state of states)
        for (const flying of [0, 0.45]) {
          const a = { ...standing, ...state } as unknown as MotionState;
          const action = motion(a, flying),
            clip = hero.animations.find((c) => c.name === action);
          assert.ok(clip, name + ' ' + action);
          const time = clipTime(clip, a as unknown as ClipState, 0.24);
          assert.ok(time >= 0 && time <= clip.duration);
          sample(action, time);
          hero.scene.updateMatrixWorld(true);
          for (const node of Object.values(nodes))
            assert.ok(node.matrixWorld.elements.every(Number.isFinite));
        }
      for (const { item, scene } of props)
        for (const aim of [0, 1]) {
          sample('CH_IDLE', 0.5);
          fit(nodes, scene, item, {
            aim,
            pitch: aim ? 0 : -0.39,
            yaw: aim ? 0 : 0.64,
            bore: 1.28,
            recoil: 0,
            load: reloadPose(0),
            slash: bladeMotion(0),
          });
          for (const grip of ['GripR', 'GripL']) {
            const marker = scene.getObjectByName(grip);
            if (!marker && grip === 'GripL') continue;
            assert.ok(marker, name + ' ' + grip);
            const err = must(nodes[grip], 'rig node ' + grip)
              .getWorldPosition(new Vector3())
              .distanceTo(marker.getWorldPosition(new Vector3()));
            assert.ok(err < 0.001, [name, item.id, aim, grip, err].join(' '));
          }
        }
    }
});

test('the five wrist modules and five deployables are animated', async () => {
  for (const item of catalog.slice(17)) {
    const asset = await load(item.id);
    const { sample, nodes } = sampler(asset);
    assert.ok(nodes[item.type === 3 ? 'WristModule' : 'HeadUnit']);
    assert.ok(asset.animations.length >= (item.type === 3 ? 1 : 3));
    for (const clip of asset.animations) {
      sample(clip.name, clip.duration * 0.5);
      asset.scene.updateMatrixWorld(true);
      for (const node of Object.values(nodes)) assert.ok(node.matrixWorld.elements.every(Number.isFinite));
    }
  }
});

test('takeoff follows simulation time without restarting the fall on long drops', () => {
  const a = { ground: false, h: 2, airTime: 0.06, v: -690 } as unknown as MotionState & ClipState;
  const launch = motion(a, 0);
  assert.equal(launch, 'CH_JUMP_LAUNCH');
  assert.equal(clipTime({ name: launch, duration: 0.13 }, a, 0.01), a.airTime);
  assert.equal(motion({ ...a, airTime: 0.16 }, 0), 'CH_AIR_RISE');
  const fall = motion({ ...a, v: 340 }, 0);
  assert.equal(fall, 'CH_AIR_FALL');
  assert.equal(clipTime({ name: fall, duration: 0.36 }, a, 1.3), 0.36);
  assert.equal(motion({ ...a, h: 0, jet: true }, 0.06), 'SELIN_WINGS_OPEN');
  assert.equal(motion({ ...a, h: 1, flip: 0.32 }, 0), 'NOEL_DOUBLE_JUMP');
});

test('secondary motion resets after a camera cut and keeps both legs articulated on slopes', async () => {
  for (const [h, id] of slots.entries()) {
    const asset = await load(id + '_Distance');
    const body = sampler(asset),
      n = body.nodes;
    const react = response(n);
    const idle = { h, i: h, u: 0, v: 0, land: 0, face: 1, hit: 0, recoil: 0 } as unknown as StudioActor;
    const position = (node: Object3D): Vector3 => node.getWorldPosition(new Vector3());
    const pose = (a: StudioActor, dt: number | null, pitch: number) => {
      body.sample('CH_IDLE', 0.1);
      react(a, 1, dt, pitch);
      expression(body, a, 1, 0.1);
      return n.Head.quaternion.clone();
    };
    const rest = pose(idle, null, 0);
    const shot = pose({ ...idle, recoil: 7, u: 300, pitchVelocity: 20 }, 0.05, 0.76);
    assert.ok(rest.angleTo(shot) > 0.01);
    for (const slope of [-1.02, 0.52]) {
      assert.deepEqual(pose(idle, null, 0), rest);
      const foot = position(n.FootR),
        knee = position(n.ShinR);
      incline(n, slope);
      const shifted = position(n.FootR);
      assert.ok(Math.abs(foot.distanceTo(knee) - shifted.distanceTo(position(n.ShinR))) < 1e-6);
      assert.ok((shifted.y - foot.y) * slope > 0, id);
    }
  }
});

test('machine soles stay on the deck when suspension compresses', () => {
  for (const crouch of [0, 0.5, 1]) {
    for (const side of [-1, 1]) {
      const height = 28 - 15 * crouch;
      const { hip, knee, foot } = linkage(
        { phase: 0, run: 0, crouch, ground: true, u: 0, face: 1 },
        side,
        height,
        0,
      );
      const ankle = height - upper * Math.cos(hip) - lower * Math.cos(hip + knee);
      assert.ok(Math.abs(ankle - 3) < 1e-6);
      assert.ok(Math.abs(hip + knee + foot) < 1e-6);
    }
  }
});

test('ability starts and releases use the authored clips and stop at landing or a camera cut', async () => {
  const airborne = { ground: false, face: 1, u: 0, v: 420, airTime: 0.45 };
  type AbilityStep = readonly [Partial<MotionState>, number | null, string];
  const sequences: readonly (readonly AbilityStep[])[] = [
    [
      [{ jet: true }, null, 'SELIN_WINGS_OPEN'],
      [{}, 0.13, 'SELIN_DESCENT_LOOP'],
    ],
    [
      [{ wall: true }, null, 'NOEL_CLING_ENTER'],
      [{ wall: true }, 0.15, 'NOEL_CLING_LOOP'],
      [{ kickOff: 0.2 }, 0.01, 'NOEL_WALL_KICK'],
    ],
    [
      [{ dash: 0.148 }, null, 'AIRA_DASH_START'],
      [{ dash: 0.08 }, 0.06, 'AIRA_DASH_TRAVEL'],
      [{}, 0.09, 'AIRA_DASH_EXIT'],
      [{}, 0.1, 'CH_AIR_FALL'],
    ],
    [
      [{ jet: true }, null, 'REN_ANTIGRAV_START'],
      [{ jet: true, v: 0 }, 0.17, 'REN_HOVER_LOOP'],
      [{}, 0.05, 'REN_HOVER_TO_FALL'],
    ],
  ];
  for (const [h, actions] of sequences.entries()) {
    for (const suffix of ['_Distance', '_Lite']) {
      const actor = actionTrack();
      const animations = (await load(slots[h] + suffix)).animations;
      for (const [state, dt, expected] of actions) {
        assert.equal(
          actor(Object.freeze({ ...airborne, h, ...state }) as unknown as MotionState, dt),
          expected,
        );
        assert.ok(
          animations.some((c) => c.name === expected),
          slots[h] + suffix + ' ' + expected,
        );
      }
      assert.equal(
        actor({ ...airborne, h, ground: true, land: 0.21, impact: 1 } as unknown as MotionState, 0.01),
        h === 0 ? 'SELIN_WINGS_FOLD' : 'CH_LAND_HARD',
      );
      assert.equal(actor({ ...airborne, h } as unknown as MotionState, null), 'CH_AIR_FALL');
    }
  }
});

test('on pistol reload the support hand reaches the magazine and the firing hand stays on the grip', async () => {
  const item = at(catalog, 8);
  for (const id of slots) {
    const { nodes: n, sample } = sampler(await load(id + '_Distance'));
    const { scene } = await load(item.id);
    const mag = must(scene.getObjectByName('Magazine'), 'magazine');
    const location = (o: Object3D): Vector3 => o.getWorldPosition(new Vector3());
    for (const progress of [0.24, 0.46, 0.64]) {
      const pose = reloadPose(progress);
      sample('CH_IDLE', 0.3);
      mag.position.y = -0.05 - pose.pull * 0.16 - pose.belt * 0.06;
      fit(n, scene, item, {
        aim: 0,
        pitch: 0.26,
        yaw: 0.39,
        roll: -0.29,
        bore: 1.28,
        recoil: 0,
        load: pose,
        slash: bladeMotion(0),
      });
      const target = mag.localToWorld(new Vector3(0, -0.035, 0));
      const error = location(n.GripL).distanceTo(target);
      assert.ok(error < 0.002, [id, progress, error].join(' '));
      assert.ok(
        location(n.GripR).distanceTo(location(must(scene.getObjectByName('GripR'), 'GripR'))) < 0.001,
      );
    }
  }
});

test('a blade trail follows the tip and never bridges a camera cut or weapon swap', () => {
  const stage = new Group(),
    tip = new Group(),
    scene = new Group();
  scene.add(tip);
  const blade = { scene, tip, item: at(catalog, 14) };
  const paint = bladeTrail(stage);
  const child = at(stage.children, 0);
  assert.ok(isMeshObject(child), 'blade trail mesh');
  const mesh = child;
  tip.position.set(1, 0, 0);
  paint(blade, 1, 0.28, true);
  assert.equal(mesh.visible, false);
  tip.position.set(0, 1, 0);
  paint(blade, 1.05, 0.23, false);
  assert.ok(mesh.visible);
  assert.equal(mesh.geometry.drawRange.count, 6);
  assert.equal(must(mesh.geometry.attributes.position, 'trail positions').getY(1), 1);
  paint(blade, 1.11, 0.17, true);
  assert.equal(mesh.visible, false);
  paint(blade, 1.14, 0.14, false);
  assert.ok(mesh.visible);
  paint(null, 1.16, 0, false);
  assert.equal(mesh.visible, false);
});

test('planted toes stay within three screen pixels during a level stride', async () => {
  const { contacts, footwork, plant } = await import('../src/features/roster/view/footwork');
  const { strideRate } = await import('../src/features/roster/motion');
  for (const [h, id] of slots.entries()) {
    const asset = await load(id + '_Distance');
    const clips = new Map(asset.animations.map((c) => [c.name, c]));
    const body = sampler(asset),
      centers = contacts(body, clips);
    const unit = h === 3 ? 34.8 : 37;
    for (const name of Object.keys(centers)) {
      const advance = footwork(),
        a = {
          h,
          phase: 0,
          crouch: +(name === 'CH_CROUCH_MOVE'),
          u: name === 'CH_RUN_B' ? -300 : 300,
          face: 1,
        };
      const length = must(advance(a, name, true), 'stride advance').length;
      for (const [j, side] of ['R', 'L'].entries()) {
        const points: number[] = [];
        for (let i = 10; i <= 40; i++) {
          const distance = length * (j * 0.5 + i / 100);
          a.phase = Math.abs(distance) * strideRate * (1 + 1.85 * a.crouch);
          const step = must(advance(a, name, false), 'stride advance');
          body.sample(name, step.fraction * must(clips.get(name), 'animation clip').duration);
          plant(body.nodes, step, unit, must(centers[name], 'foot contacts'));
          points.push(
            distance + must(body.nodes['Toe' + side], 'toe node').getWorldPosition(new Vector3()).z * unit,
          );
        }
        const drift = 1.83 * (Math.max(...points) - Math.min(...points));
        assert.ok(drift <= 3, id + ' ' + name + ' ' + side + ' ' + drift);
      }
    }
  }
});

test('the sleeve sits inside the wrist shoe and below the payload in both LODs', async () => {
  const rifle = await load('VLR-7');
  const point = new Vector3();
  for (const [h, name] of slots.entries()) {
    for (const lod of ['_Lite', '_Distance']) {
      const hero = await load(name + lod);
      const { nodes, sample } = sampler(hero);
      const seat = new Group();
      nodes.WristModule.add(seat);
      fitCuff(nodes, h, seat);
      for (const aim of [0, 1]) {
        sample('CH_IDLE', 0.5);
        fit(nodes, rifle.scene, at(catalog, 0), {
          aim,
          pitch: aim ? 0 : -0.39,
          yaw: aim ? 0 : 0.64,
          bore: 1.28,
          recoil: 0,
          load: reloadPose(aim ? 0 : 0.5),
          slash: bladeMotion(0),
        });
        hero.scene.updateMatrixWorld(true);
        const inverse = seat.matrixWorld.clone().invert();
        let outside = -Infinity;
        hero.scene.traverse((mesh) => {
          if (!isSkinnedMesh(mesh)) return;
          const arm = mesh.skeleton.bones.findIndex((bone) => bone === nodes.ForearmL);
          const skinIndex = must(mesh.geometry.attributes.skinIndex, 'skinIndex attribute');
          for (let i = 0; i < skinIndex.count; i++) {
            if (skinIndex.getX(i) !== arm && skinIndex.getY(i) !== arm) continue;
            mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
            // Shared 14 x 9 cm footprint of the five device housings.
            if (Math.abs(point.y) < 0.07 && Math.abs(point.z) < 0.045) outside = Math.max(outside, point.x);
          }
        });
        assert.ok(outside < 0 && outside > -0.019, name + lod + ' ' + outside);
      }
    }
  }
});

test('folded feathers fan out sideways and extend on takeoff', async () => {
  for (const lod of ['_Lite', '_Distance']) {
    const { nodes, sample } = sampler(await load('Selin' + lod));
    for (const side of ['L', 'R']) {
      const tip = () =>
        nodes.Chest.worldToLocal(
          must(nodes['Blade0' + side], 'blade tip').localToWorld(
            new Vector3(side === 'L' ? 0.82 : -0.82, -0.079, 0),
          ),
        );
      sample('CH_IDLE', 0);
      const idle = tip();
      assert.ok(Math.abs(idle.x) > 0.65 && idle.z > -0.4);
      sample('SELIN_FLIGHT_HOVER_LOOP', 0);
      assert.ok(Math.abs(tip().x) > Math.abs(idle.x) + 0.18);
    }
  }
});

test('hangar choreography matches each Studio clip and clears jets on exit', async () => {
  for (const h of [0, 1, 3]) {
    const asset = await load(at(slots, h) + '_Lite');
    const { nodes, sample } = sampler(asset);
    for (const wall of h === 1 ? [true, false] : [false]) {
      const cue = showcase(h, wall, 2.2),
        clip = must(cue.clip, 'showcase clip'),
        t = cue.t;
      const { duration } = must(
        asset.animations.find((c) => c.name === clip),
        'showcase animation',
      );
      assert.ok(Math.abs(showcase(h, wall, duration + 0.01).t - 0.01) < 1e-5);
      sample(clip, t);
      assert.ok(nodes.Hips.position.y > 1.2);
      sample('CH_RUN_F', 0);
      for (const node of Object.values(nodes))
        if (/^(GyroFX|JetFX)/.test(node.name)) assert.ok(node.scale.x < 0.001);
    }
  }
  assert.ok(must(showcase(2, false, 0.9).dash, 'dash') > 0);
  assert.ok(must(showcase(2, false, 1.8).land, 'land') > 0);
  assert.equal(must(showcase(2, false, 2.7).x, 'x'), 0);
});

test('inspection raises the weapon before firing and pauses after a burst', () => {
  const shot = (t: number) => firing(t, 0.17, 3);
  assert.equal(shot(0).aim, 0);
  assert.equal(shot(0.2).cycle, Infinity);
  assert.equal(shot(0.42).aim, 1);
  assert.equal(shot(0.42).cycle, 0);
  assert.ok(shot(0.77).cycle < 0.02);
  assert.ok(shot(0.94).cycle > 0.17);
  assert.equal(shot(1.8).aim, 0);
});

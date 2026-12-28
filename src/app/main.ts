import { createWarOnline } from '@online';
import { createWarCommerce } from '@commerce';
import platform from '@platform';
import {
  enable,
  snd,
  toggleMute,
  audioScene,
  bossMusic,
  movement,
  setSuppressed,
  dispose as disposeAudio,
} from '../audio/audio';
import { GameLoop } from '../core/GameLoop';
import { createBattleSystem } from '../features/battle/battle.system';
import { CareerStore } from '../features/career/career.store';
import { controls } from '../input/input';
import { resources } from '../resources/assets';
import { hangarAssets, matchAssets } from '../resources/groups';
import { url } from '../resources/images';
import { hangar } from '../ui/hangar/menu';
import { createView } from './GameView';
import * as loading from './loading';
import { WarApp } from './WarApp';
import { hudSize } from './WarApp.state';
import type {
  WarAppDeps,
  WarAudio,
  WarDom,
  WarInputBinding,
  WarInputHost,
  WarPlatform,
} from './WarApp.types';

function byId<T extends HTMLElement>(id: string, kind: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new Error('Missing or invalid #' + id);
  return found;
}

function listen(target: EventTarget, type: string, handler: (event: Event) => void): () => void {
  target.addEventListener(type, handler);
  return () => {
    target.removeEventListener(type, handler);
  };
}

/** One fresh gameplay/career seed per call; RNGs themselves are created by WarApp. */
function nextSeed(): number {
  const word = new Uint32Array(1);
  crypto.getRandomValues(word);
  return word[0] ?? 0x9e3779b9;
}

function installFonts(): void {
  for (const [family, file] of [
    ['tech', 'CondBold'],
    ['heavy', 'ExtraBoldItalic'],
  ] as const) {
    const font = new FontFace(family, 'url(' + url('fonts/OpenSans-' + file) + ')');
    document.fonts.add(font);
  }
}

function browserDom(canvas: HTMLCanvasElement): WarDom {
  const hud = byId('hud', HTMLCanvasElement);
  const hudContext = hud.getContext('2d');
  if (!hudContext) throw new Error('Missing 2D context for #hud');
  const go = byId('go', HTMLButtonElement);
  const tip = byId('tip', HTMLElement);
  const poses = byId('poses', HTMLElement);
  const networkNotice = byId('networkNotice', HTMLElement);
  const resizeHUD = (): void => {
    const { width, height } = hudSize(hud.clientWidth, window.devicePixelRatio);
    hud.width = width;
    hud.height = height;
  };
  resizeHUD();
  window.addEventListener('resize', resizeHUD);
  let disposed = false;
  return {
    get documentHidden(): boolean {
      return document.hidden;
    },
    get goDisabled(): boolean {
      return go.disabled;
    },
    isRailPreviewSelected(): boolean {
      return Boolean(document.querySelector('#poses button:nth-child(6).on'));
    },
    setGoDisabled(disabled: boolean): void {
      go.disabled = disabled;
    },
    showTip(message: string): void {
      tip.textContent = message;
    },
    setNetworkNotice(text: string | null): void {
      const visible = typeof text === 'string' && text.length > 0;
      networkNotice.textContent = visible ? text : '';
      networkNotice.hidden = !visible;
    },
    setBodyLoading(active: boolean): void {
      if (active) document.body.dataset.loading = 'preview';
      else delete document.body.dataset.loading;
    },
    clearHud(): void {
      hudContext.clearRect(0, 0, hud.width, hud.height);
    },
    paintHud(painter): void {
      painter(hudContext);
    },
    onPosesClick(listener: () => void): () => void {
      return listen(poses, 'click', () => {
        listener();
      });
    },
    onContextLost(listener: () => void): () => void {
      return listen(canvas, 'webglcontextlost', (event) => {
        event.preventDefault();
        listener();
      });
    },
    onContextRestored(listener: () => void): () => void {
      return listen(canvas, 'webglcontextrestored', () => {
        listener();
      });
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      window.removeEventListener('resize', resizeHUD);
      delete document.body.dataset.loading;
      networkNotice.textContent = '';
      networkNotice.hidden = true;
    },
  };
}

function browserInput(host: WarInputHost): WarInputBinding {
  const hud = byId('hud', HTMLCanvasElement);
  const commands = controls(hud, host.toggle, host.sound, host.playing, host.state);
  let disposed = false;
  return {
    commands,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      window.onkeydown = null;
      window.onkeyup = null;
      window.onblur = null;
      window.onmouseup = null;
      window.oncontextmenu = null;
      hud.onwheel = null;
      hud.onmousemove = null;
      hud.onmousedown = null;
    },
  };
}

const canvas = byId('world', HTMLCanvasElement);
const audio: WarAudio = {
  enable,
  snd,
  toggleMute,
  audioScene,
  boss: bossMusic,
  movement,
  setSuppressed,
  dispose: disposeAudio,
};
const warPlatform: WarPlatform = platform;
const deps: WarAppDeps = {
  platform: warPlatform,
  audio,
  loading,
  resources,
  dom: browserDom(canvas),
  createInput: browserInput,
  createLoop: (options) => new GameLoop(options),
  createView: () => createView(canvas),
  loadCombat: () => import('./combat'),
  createBattle: createBattleSystem,
  createCareer: (storage, options) => new CareerStore(storage, options),
  createHangar: hangar,
  matchAssets: (snapshot) => matchAssets(snapshot),
  hangarAssets: (hero, options, rail) => hangarAssets(hero, options, rail),
  installFonts,
  now: () => Date.now(),
  randomSeed: nextSeed,
  reload: () => location.reload(),
  online: createWarOnline,
  commerce: createWarCommerce,
};
const app = new WarApp(deps);
void app.init();
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    app.dispose();
  });
}

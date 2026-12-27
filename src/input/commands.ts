import { pickSpawn } from '../features/battle/ai/tactics';
import type { KeyState, MatchCommand, MatchState } from '../features/battle/match/model';

// The input source writes logical screen coordinates and key transitions.
// The simulation consumes a snapshot once per fixed tick.
export type CommandState = Pick<MatchState, 'level'> | null | undefined;

export interface CommandSources {
  toggle: (code: string) => void;
  sound: () => void;
  playing: () => boolean;
  state: () => CommandState;
}

export interface AimFrame {
  readonly mx: number;
  readonly my: number;
  readonly scoreboard: boolean | undefined;
  readonly map: boolean | undefined;
  readonly hidden: boolean;
}

export interface InputFrame extends MatchCommand {
  mx: number;
  my: number;
  zoom: number;
  K: KeyState;
  jump: boolean;
  swap: number | false;
  fire: boolean;
  shield: boolean;
  order: number;
  spawnChoice: number | undefined;
}

export interface InputCommands {
  press(code: string, repeat?: boolean): void;
  pointer(button: number, down: boolean): void;
  release(code: string): void;
  move(x: number, y: number): void;
  wheel(delta: number): void;
  readonly aim: AimFrame;
  consume(): InputFrame;
  clear(): void;
}

export function createCommands({ toggle, sound, playing, state }: CommandSources): InputCommands {
  let spawnChoice: number | undefined;
  let K: Record<string, boolean> = {};
  let hidden = false,
    zoom = 1.83,
    mx = 890,
    my = 344,
    fire = false,
    shield = false,
    jump = false,
    order = 0,
    swap: number | false = false;
  function press(code: string, repeat = false): void {
    K[code] = true;
    if (repeat) return;
    if (['Enter', 'Escape', 'KeyT'].includes(code)) toggle(code);
    if (['Space', 'KeyW'].includes(code)) jump = true;
    if (code === 'KeyV') sound();
    if (playing() && ['Home', 'End'].includes(code)) {
      zoom = code === 'Home' ? 1 : 2.65;
    }
    if (playing() && code === 'KeyH') hidden = !hidden;
    if (playing() && ['BracketLeft', 'BracketRight'].includes(code)) swap = code === 'BracketLeft' ? -1 : 6;
    if (code === 'KeyQ' && playing()) order++;
    if (['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(code)) {
      toggle(code);
      swap = Number(code.at(-1));
    }
  }
  function pointer(button: number, down: boolean): void {
    if (!down) {
      if (button === 0) fire = false;
      if (button === 2) shield = false;
      return;
    }
    if (playing() && (K.KeyM || K.Tab)) {
      fire = shield = false;
      if (button === 0 && K.KeyM && !K.Tab) {
        const current = state();
        if (current) spawnChoice = pickSpawn(current.level, mx, my);
      }
      return;
    }
    if (button === 0) fire = true;
    if (button === 2) shield = true;
  }
  return {
    press,
    pointer,
    release(code: string): void {
      K[code] = false;
    },
    move(x: number, y: number): void {
      mx = x;
      my = y;
    },
    wheel(delta: number): void {
      zoom = Math.max(1, Math.min(2.65, zoom - Math.sign(delta) * 0.14));
    },
    get aim(): AimFrame {
      return { mx, my, scoreboard: K.Tab, map: K.KeyM, hidden };
    },
    consume(): InputFrame {
      const command: InputFrame = {
        mx,
        my,
        zoom,
        K,
        jump,
        swap,
        fire: fire && !K.KeyM && !K.Tab,
        shield: shield && !K.KeyM && !K.Tab,
        order,
        spawnChoice,
      };
      spawnChoice = undefined;
      order = 0;
      jump = swap = false;
      return command;
    },
    clear(): void {
      spawnChoice = undefined;
      K = {};
      hidden = false;
      order = 0;
      jump = swap = fire = shield = false;
    },
  };
}

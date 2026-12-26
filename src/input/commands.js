import { pickSpawn } from "../game/ai/tactics.js";
// The input source writes logical screen coordinates and key transitions.
// The simulation consumes a snapshot once per fixed tick.
export function createCommands({ toggle, sound, playing, state }) {
  let spawnChoice;
  let K = {},
    hidden = false,
    zoom = 1.83,
    mx = 890,
    my = 344,
    fire = false,
    shield = false,
    jump = false,
    order = 0,
    swap = false;
  function press(code, repeat = false) {
    K[code] = true;
    if (repeat) return;
    if (["Enter", "Escape", "KeyT"].includes(code)) toggle(code);
    if (["Space", "KeyW"].includes(code)) jump = true;
    if (code === "KeyV") sound();
    if (playing() && ["Home", "End"].includes(code)) {
      zoom = code === "Home" ? 1 : 2.65;
    }
    if (playing() && code === "KeyH") hidden = !hidden;
    if (playing() && ["BracketLeft", "BracketRight"].includes(code))
      swap = code === "BracketLeft" ? -1 : 6;
    if (code === "KeyQ" && playing()) order++;
    if (["Digit1", "Digit2", "Digit3", "Digit4", "Digit5"].includes(code)) {
      toggle(code);
      swap = Number(code.at(-1));
    }
  }
  function pointer(button, down) {
    if (!down) {
      if (button === 0) fire = false;
      if (button === 2) shield = false;
      return;
    }
    if (playing() && (K.KeyM || K.Tab)) {
      fire = shield = false;
      if (button === 0 && K.KeyM && !K.Tab && state())
        spawnChoice = pickSpawn(state().level, mx, my);
      return;
    }
    if (button === 0) fire = true;
    if (button === 2) shield = true;
  }
  return {
    press,
    pointer,
    release(code) {
      K[code] = false;
    },
    move(x, y) {
      mx = x;
      my = y;
    },
    wheel(delta) {
      zoom = Math.max(1, Math.min(2.65, zoom - Math.sign(delta) * 0.14));
    },
    get aim() {
      return { mx, my, scoreboard: K.Tab, map: K.KeyM, hidden };
    },
    consume() {
      const command = {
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
    clear() {
      spawnChoice = undefined;
      K = {};
      hidden = false;
      order = 0;
      jump = swap = fire = shield = false;
    },
  };
}

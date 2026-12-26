import { pickSpawn } from "./tactics.js";
export function controls(
  c,
  toggle,
  sound,
  playing = () => false,
  state = () => null,
) {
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
  window.onkeydown = (e) => {
    if (
      e.target?.matches?.(
        "input[type=search],input[type=text],input[type=range]",
      )
    ) {
      if (e.code === "Escape") {
        e.preventDefault();
        toggle(e.code);
      }
      return;
    }
    if (e.target?.tagName === "SELECT") {
      if (e.code === "Escape") toggle(e.code);
      return;
    }
    if (
      e.target?.matches?.("input, button") &&
      ["Enter", "Space"].includes(e.code) &&
      e.target.matches(":focus-visible")
    )
      return;
    K[e.code] = true;
    if (
      ["Enter", "Escape", "Space"].includes(e.code) ||
      (e.code === "Tab" && playing())
    )
      e.preventDefault();
    if (e.repeat) return;
    if (["Enter", "Escape", "KeyT"].includes(e.code)) toggle(e.code);
    if (["Space", "KeyW"].includes(e.code)) jump = true;
    if (e.code === "KeyV") sound();
    if (playing() && ["Home", "End"].includes(e.code)) {
      e.preventDefault();
      zoom = e.code === "Home" ? 1 : 2.65;
    }
    if (playing() && e.code === "KeyH") hidden = !hidden;
    if (playing() && ["BracketLeft", "BracketRight"].includes(e.code))
      swap = e.code === "BracketLeft" ? -1 : 6;
    if (e.code === "KeyQ" && playing()) order++;
    if (["Digit1", "Digit2", "Digit3", "Digit4", "Digit5"].includes(e.code)) {
      toggle(e.code);
      swap = Number(e.code.at(-1));
    }
  };
  window.onkeyup = (e) => (K[e.code] = false);
  window.onblur = () => {
    toggle("blur");
    for (let k in K) K[k] = false;
  };
  c.onwheel = (e) => {
    e.preventDefault();
    zoom = Math.max(1, Math.min(2.65, zoom - Math.sign(e.deltaY) * 0.14));
  };
  c.onmousemove = (e) => {
    let r = c.getBoundingClientRect();
    mx = ((e.clientX - r.left) * 1280) / r.width;
    my = ((e.clientY - r.top) * 720) / r.height;
  };
  c.onmousedown = (e) => {
    c.onmousemove(e);
    if (playing() && (K.KeyM || K.Tab)) {
      fire = shield = false;
      if (e.button === 0 && K.KeyM && !K.Tab && state())
        spawnChoice = pickSpawn(state().level, mx, my);
      return;
    }
    if (e.button === 0) fire = true;
    if (e.button === 2) shield = true;
  };
  window.onmouseup = (e) => {
    if (e.button === 0) fire = false;
    if (e.button === 2) shield = false;
  };
  window.oncontextmenu = (e) => e.preventDefault();

  return {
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

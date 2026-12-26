import { createCommands } from "./commands.js";
export function controls(
  c,
  toggle,
  sound,
  playing = () => false,
  state = () => null,
) {
  const commands = createCommands({ toggle, sound, playing, state });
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
    if (
      ["Enter", "Escape", "Space"].includes(e.code) ||
      (["Tab", "Home", "End"].includes(e.code) && playing())
    )
      e.preventDefault();
    commands.press(e.code, e.repeat);
  };
  window.onkeyup = (e) => commands.release(e.code);
  window.onblur = () => {
    toggle("blur");
    commands.clear();
  };
  c.onwheel = (e) => {
    e.preventDefault();
    commands.wheel(e.deltaY);
  };
  c.onmousemove = (e) => {
    const r = c.getBoundingClientRect();
    commands.move(
      ((e.clientX - r.left) * 1280) / r.width,
      ((e.clientY - r.top) * 720) / r.height,
    );
  };
  c.onmousedown = (e) => {
    c.onmousemove(e);
    commands.pointer(e.button, true);
  };
  window.onmouseup = (e) => commands.pointer(e.button, false);
  window.oncontextmenu = (e) => e.preventDefault();
  return commands;
}

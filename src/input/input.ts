import { createCommands } from './commands';
import type { CommandState, InputCommands } from './commands';

export interface ControlSurface extends Pick<GlobalEventHandlers, 'onwheel' | 'onmousemove' | 'onmousedown'> {
  getBoundingClientRect(): DOMRect;
}

interface MatchableTarget extends EventTarget {
  matches(selector: string): boolean;
}

function isMatchable(target: EventTarget | null | undefined): target is MatchableTarget {
  return (
    target !== null &&
    target !== undefined &&
    typeof target === 'object' &&
    'matches' in target &&
    typeof target.matches === 'function'
  );
}

function matchesSelector(target: EventTarget | null | undefined, selector: string): boolean {
  return isMatchable(target) && target.matches(selector);
}

function tagNameOf(target: EventTarget | null | undefined): string | undefined {
  if (target === null || target === undefined || typeof target !== 'object' || !('tagName' in target))
    return undefined;
  return typeof target.tagName === 'string' ? target.tagName : undefined;
}

export function controls(
  c: ControlSurface,
  toggle: (code: string) => void,
  sound: () => void,
  playing: () => boolean = () => false,
  state: () => CommandState = () => null,
): InputCommands {
  const commands = createCommands({ toggle, sound, playing, state });
  window.onkeydown = (e) => {
    const target = e.target;
    if (matchesSelector(target, 'input[type=search],input[type=text],input[type=range]')) {
      if (e.code === 'Escape') {
        e.preventDefault();
        toggle(e.code);
      }
      return;
    }
    if (tagNameOf(target) === 'SELECT') {
      if (e.code === 'Escape') toggle(e.code);
      return;
    }
    if (
      matchesSelector(target, 'input, button') &&
      ['Enter', 'Space'].includes(e.code) &&
      matchesSelector(target, ':focus-visible')
    )
      return;
    if (
      ['Enter', 'Escape', 'Space'].includes(e.code) ||
      (['Tab', 'Home', 'End'].includes(e.code) && playing())
    )
      e.preventDefault();
    commands.press(e.code, e.repeat);
  };
  window.onkeyup = (e) => commands.release(e.code);
  window.onblur = () => {
    toggle('blur');
    commands.clear();
  };
  c.onwheel = (e) => {
    e.preventDefault();
    commands.wheel(e.deltaY);
  };
  const move = (e: MouseEvent): void => {
    const r = c.getBoundingClientRect();
    commands.move(((e.clientX - r.left) * 1280) / r.width, ((e.clientY - r.top) * 720) / r.height);
  };
  c.onmousemove = move;
  c.onmousedown = (e) => {
    move(e);
    commands.pointer(e.button, true);
  };
  window.onmouseup = (e) => commands.pointer(e.button, false);
  window.oncontextmenu = (e) => e.preventDefault();
  return commands;
}

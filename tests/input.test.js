import { test } from "node:test";
import assert from "node:assert/strict";
import { createCommands } from "../src/input/commands.js";

test("input commands work without DOM, held and one-shot actions are independent", () => {
  const input = createCommands({
    toggle() {},
    sound() {},
    playing: () => true,
    state: () => null,
  });
  input.move(640, 360);
  input.pointer(0, true);
  input.press("Space");
  input.press("KeyD");
  input.press("Digit2");
  input.wheel(1);
  const first = input.consume();
  assert.deepEqual(
    [first.mx, first.my, first.jump, first.swap, first.fire],
    [640, 360, true, 2, true],
  );
  assert.ok(first.zoom < 1.83);
  const second = input.consume();
  assert.ok(second.fire && second.K.KeyD && !second.jump && !second.swap);
  input.release("KeyD");
  input.press("Tab");
  assert.ok(!input.consume().fire);
  input.clear();
  assert.deepEqual(input.consume().K, {});
  assert.ok(!input.consume().fire);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { filterStep, stickToTilt, padToTilt } from '../src/input.js';

test('key filter reaches 95 % after the chosen time, at any frame rate', () => {
  for (const hz of [30, 60, 144]) {
    let v = 0; for (let i = 0; i < 0.4 * hz; i++) v = filterStep(v, 1, 400, 1 / hz);
    assert.ok(Math.abs(v - 0.95) < 0.02, `${hz} Hz: ${v}`);
  }
  assert.equal(filterStep(0, 1, 0, 1 / 60), 1);
});
test('stick is proportional outside the dead zone', () => {
  assert.deepEqual(stickToTilt(0.1, 0, 12), [0, 0]);
  assert.ok(Math.abs(stickToTilt(0.56, 0, 12)[0] - 0.5) < 1e-9);
  assert.ok(Math.abs(stickToTilt(0, -1, 12)[1] - 1) < 1e-9);
});
test('stick modes: left, right and split', () => {
  const axes = [1, 0.5, -1, -1]; // left stick right+down, right stick left+up
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} vs ${b}`));
  near(padToTilt([1, 0, 0, -1], 'left', 0), [1, 0]);
  near(padToTilt([1, 0, 0, -1], 'right', 0), [0, 1]);
  near(padToTilt(axes, 'split', 0), [1, 1]); // ignores left-stick y and right-stick x
  near(padToTilt([0.05, 1, 1, 0.05], 'split', 12), [0, 0]);
});

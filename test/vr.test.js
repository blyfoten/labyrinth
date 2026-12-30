import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Euler } from 'three';
import { turnSince, leanToTilt } from '../src/vr.js';

const rad = Math.PI / 180;
const e = (x, y, z) => new Quaternion().setFromEuler(new Euler(x * rad, y * rad, z * rad, 'YXZ'));
const X = (d) => e(d, 0, 0), Z = (d) => e(0, 0, d), Y = (d) => e(0, d, 0);
const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} vs ${b}`));
const tilt = (worldTurn, held) => leanToTilt(turnSince(held.clone().premultiply(worldTurn), held), 30);

test('leaning the controller leans the board the same way, however it is held', () => {
  for (const held of [e(0, 0, 0), e(-50, 20, 10), e(35, 140, -80)]) {
    near(tilt(new Quaternion(), held), [0, 0]);
    near(tilt(Z(-15), held), [0.5, 0]);  // right edge down
    near(tilt(X(-15), held), [0, 0.5]);  // far edge down
    near(tilt(X(30), held), [0, -1]);
    near(tilt(Z(80), held), [-1, 0]);    // clamped
    near(tilt(Y(70), held), [0, 0]);     // turning around does nothing
    near(tilt(Z(-15).multiply(Y(90)), held), [0.5, 0]);
  }
});

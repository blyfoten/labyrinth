import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, reset, step, routeLength, R, G, DT, MAX_TILT, toBoard } from '../src/physics.js';
import { autopilot } from './autopilot.js';
import { holes, holeRadius, walls, wallWidth } from '../src/level.js';

const run = (g, sec, f) => { for (let i = 0; i < sec / DT; i++) { f?.(g); step(g); } return g; };
function at(x, y, target = [0, 0]) {
  const g = createGame(); const [a, b] = toBoard([x, y]);
  g.balls[0].p = [a, b, R]; g.state = 'playing'; g.target = target; return g;
}

test('rolls without slipping at 5/7 g sin(tilt)', () => {
  const g = at(100, 230, [1, 0]); g.balls[0].p = [-300, 188, R]; g.tilt = [MAX_TILT, 0];
  // short run so no wall is reached
  run(g, 0.1);
  const expected = (5 / 7) * G * Math.sin(MAX_TILT) * 0.1 - 0.0025 * G * 0.1;
  assert.ok(Math.abs(g.balls[0].v[0] - expected) / expected < 0.03, `${g.balls[0].v[0]} vs ${expected}`);
  assert.ok(Math.abs(g.balls[0].v[0] - R * g.balls[0].w[1]) < 1);
});

test('keeps rolling when the board is levelled, then comes to rest', () => {
  const g = at(700, 25); g.balls[0].v = [60, 0, 0]; g.balls[0].w = [0, 60 / R, 0];
  const x = g.balls[0].p[0]; run(g, 0.3);
  assert.ok(g.balls[0].p[0] - x > 12); run(g, 3); assert.ok(Math.hypot(g.balls[0].v[0], g.balls[0].v[1]) < 1);
});

test('never passes through a wall or the frame, even at speed', () => {
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const W = walls.flatMap((w) => w.slice(1).map((p, i) => [toBoard(w[i]), toBoard(p)]));
  for (let n = 0; n < 60; n++) {
    const g = createGame(); g.state = 'playing';
    const a = rnd() * 6.28; g.balls[0].v = [2500 * Math.cos(a), 2500 * Math.sin(a), 0];
    run(g, 2, () => {
      if (rnd() < 0.01) g.target = [rnd() * 2 - 1, rnd() * 2 - 1];
      assert.ok(g.balls[0].p.every(Number.isFinite));
      if (g.balls[0].p[2] < 0) return;
      assert.ok(Math.abs(g.balls[0].p[0]) < 507 - R + 7 && Math.abs(g.balls[0].p[1]) < 424 - R + 7, 'left the board');
      for (const [[ax, ay], [bx, by]] of W) {
        const dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, ((g.balls[0].p[0] - ax) * dx + (g.balls[0].p[1] - ay) * dy) / (dx * dx + dy * dy)));
        assert.ok(Math.hypot(g.balls[0].p[0] - ax - t * dx, g.balls[0].p[1] - ay - t * dy) > wallWidth / 2, 'inside a wall');
      }
    });
  }
});

test('drops through every hole', () => {
  for (const [x, y] of holes) { const g = at(x + holeRadius - 4, y); run(g, 1.5); assert.equal(g.state, 'lost', `hole ${x},${y}`); assert.ok(g.balls[0].p[2] <= -200); }
});

test('dust slows the ball and turns it, without stopping it for good', () => {
  const lane = (dust) => {
    const g = createGame('normal', dust); g.state = 'playing'; g.target = [-0.3, 0];
    const [b] = g.balls; b.p = [...toBoard([530, 50]), R];
    run(g, 5, () => { if (g.balls[0].p[0] < toBoard([430, 0])[0]) g.state = 'ready'; });
    return { time: g.time, turn: Math.abs(b.v[1] / b.v[0]), crushed: g.crushed.size };
  };
  const clean = lane(false), dusty = lane(true);
  assert.ok(clean.turn < 1e-9 && clean.crushed === 0);
  assert.ok(dusty.time > clean.time && dusty.time < 2 * clean.time, `${dusty.time} vs ${clean.time}`);
  assert.ok(dusty.turn > 0.01 && dusty.crushed > 2);
});

test('the whole route can be completed by steering the board', () => {
  const g = autopilot();
  console.log(`autopilot: ${g.state}, ${g.time.toFixed(1)} s, ${Math.round(100 * g.balls[0].progress / routeLength)} %`);
  assert.equal(g.state, 'won');
});

test('insane mode: two balls start at opposite ends, on the same tilt', () => {
  const g = createGame('insane'); const [a, b] = g.balls;
  assert.deepEqual(a.goal, b.p.slice(0, 2)); assert.deepEqual(b.goal, a.p.slice(0, 2));
  reset(g, 'normal'); assert.equal(g.balls.length, 1);
});

test('balls bounce off each other, keep their momentum and never overlap', () => {
  const g = createGame('insane'); g.state = 'playing'; const [a, b] = g.balls;
  a.p = [-300, 188, R]; b.p = [-240, 188, R]; a.v = [300, 0, 0]; a.w = [0, 300 / R, 0];
  let near = 1e9; run(g, 0.12, () => { near = Math.min(near, Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1])); });
  assert.ok(near > 2 * R - 3, `closest ${near}`);
  // Impact gives 15 and 285; then each ball's spin settles into rolling: 5/7 v + 2/7 r w.
  assert.ok(Math.abs(a.v[0] - (15 * 5 + 300 * 2) / 7) < 15 && Math.abs(b.v[0] - (285 * 5) / 7) < 15, `${a.v[0]} ${b.v[0]}`);
  assert.ok(Math.abs(a.v[0] + b.v[0] - 300) < 30);
});

test('insane mode: one ball home parks, both home wins, one lost ends it', () => {
  const g = createGame('insane'); g.state = 'playing'; const [a, b] = g.balls;
  b.p = [-300, 188, R]; a.p = [...a.goal, R]; step(g);
  assert.ok(a.done && g.state === 'playing');
  g.target = [1, 1]; const at = [...a.p]; run(g, 0.05); assert.deepEqual(a.p, at);
  b.p = [...b.goal, R]; step(g); assert.equal(g.state, 'won');
  const h = createGame('insane'); h.state = 'playing'; h.balls[1].p = [...toBoard(holes[5]), R];
  run(h, 1.5); assert.equal(h.state, 'lost');
});

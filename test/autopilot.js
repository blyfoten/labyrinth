// Steers one ball along the route; used by the tests to produce a real winning run.
import { createGame, step, pointAt, routeLength, G, MAX_TILT } from '../src/physics.js';

export function autopilot(dust = false) {
  const g = createGame('normal', dust); g.state = 'playing';
  const [ball] = g.balls, a = (MAX_TILT * G * 5) / 7;
  for (let s = 0; g.state === 'playing' && g.time < 260; step(g)) {
    let q = pointAt(s);
    while (s < routeLength && Math.hypot(q[0] - ball.p[0], q[1] - ball.p[1]) < 12) q = pointAt((s += 2));
    g.target = [0, 1].map((k) => Math.max(-1, Math.min(1, (22 * (q[k] - ball.p[k]) - 7 * ball.v[k]) / a)));
  }
  return g;
}

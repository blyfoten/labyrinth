// Steel ball on a tilting board. No rendering here, so it also runs in Node.
// Board frame: x right, y away from the player, z up; origin at the floor's centre.
//
// The score server replays each run, so every browser must get exactly the same result. Only + - * /
// and Math.sqrt are the same everywhere; do not use Math.sin, Math.exp, Math.hypot, ** and the like.
import { floor, holes, holeRadius, walls, wallWidth, start, finish, route } from './level.js';

const CX = (floor.x0 + floor.x1) / 2, CY = (floor.y0 + floor.y1) / 2;
export const toBoard = ([x, y]) => [x - CX, CY - y];

export const R = 20;                  // ball radius (holes are 27)
export const G = 20000;               // gravity, units/s² (about 0.6 of real, for playability)
export const MAX_TILT = 4 * Math.PI / 180;
export const DT = 1 / 480;
const FOLLOW = 0.018575;              // share of the way to the target tilt per step (rate 9/s)
export const HOLD = 8;                // the steering is sampled every 8th step (60 times a second)
const FINE = 1000;                    // and rounded to 1/1000 of full tilt
const ROLLING = 0.0025;               // rolling resistance
const FLOOR = { e: 0.2, mu: 0.25 };
const WALL = { e: 0.45, mu: 0.12 };
const RIM = { e: 0.25, mu: 0.2 };

const len2 = (x, y) => Math.sqrt(x * x + y * y);
const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
const sin = (a) => a * (1 - a * a / 6 * (1 - a * a / 20)); // the tilt never exceeds 4°

const HX = (floor.x1 - floor.x0) / 2, HY = (floor.y1 - floor.y0) / 2;
const H = holes.map(toBoard);
const W = walls.flatMap((w) => w.slice(1).map((p, i) => [...toBoard(w[i]), ...toBoard(p)]));
const REACH = R + wallWidth / 2;
const near = W.map(([ax, ay, bx, by]) => [Math.min(ax, bx) - REACH, Math.max(ax, bx) + REACH, Math.min(ay, by) - REACH, Math.max(ay, by) + REACH]);
const FIN = toBoard(finish);

const path = route.map(toBoard);
path[0] = toBoard(start); path.push(FIN);
const cum = [0];
for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + len2(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
export const routeLength = cum.at(-1);
export function pointAt(s) {
  let i = 1;
  while (i < path.length - 1 && cum[i] < s) i++;
  const t = Math.min(1, Math.max(0, (s - cum[i - 1]) / (cum[i] - cum[i - 1])));
  return [0, 1].map((k) => path[i - 1][k] + t * (path[i][k] - path[i - 1][k]));
}

// Grains of dust: [x, y, size]. Everyone gets the same ones, so dusty times can be compared too.
export const grains = [];
const BRAKE = 0.35, KNOCK = 1.5;
const CELL = 12; // more than the furthest a ball touches a grain
const cells = new Map(), cellOf = (x, y) => Math.floor((x + HX) / CELL) * 1000 + Math.floor((y + HY) / CELL);
{
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  while (grains.length < 4200) {
    const x = (rnd() * 2 - 1) * (HX - 3), y = (rnd() * 2 - 1) * (HY - 3), u = rnd();
    if (H.some(([a, b]) => len2(x - a, y - b) < holeRadius + 2)) continue;
    if ([path[0], FIN].some(([a, b]) => len2(x - a, y - b) < R)) continue; // not under a waiting ball
    if (W.some((w) => wallDistance(w, x, y).d < wallWidth / 2 + 2)) continue;
    const at = cellOf(x, y);
    if (!cells.has(at)) cells.set(at, []);
    cells.get(at).push(grains.length);
    grains.push([x, y, 0.7 + 1.9 * u * u]);
  }
}

// mode 'normal': one ball, start → star.
// mode 'insane': a second ball runs the route backwards, star → start, on the same tilt.
// dust: grains lie on the board. Each one slows the ball and knocks it aside, once, and is then crushed.
export function createGame(mode = 'normal', dust = false) {
  const g = { state: 'ready', mode, dust, time: 0, tick: 0, target: [0, 0], balls: [] };
  reset(g);
  return g;
}

function makeBall(reverse) {
  const [from, to] = reverse ? [FIN, path[0]] : [path[0], FIN];
  return { p: [...from, R], v: [0, 0, 0], w: [0, 0, 0], reverse, goal: to, progress: 0, done: false };
}

export function reset(g, mode = g.mode, dust = g.dust) {
  g.state = 'ready'; g.mode = mode; g.dust = dust; g.time = 0; g.tick = 0;
  g.tilt = [0, 0]; // every run starts level, so it can be replayed
  g.log = [];      // steering samples: right, away, right, away, ...
  g.crushed = new Set(); // indexes into `grains`, in the order they were hit
  g.balls = mode === 'insane' ? [makeBall(false), makeBall(true)] : [makeBall(false)];
  g.target = [0, 0];
}

// Contact with a surface whose normal n points at the ball. Mass is 1, inertia 2/5 r².
function contact(ball, nx, ny, nz, pen, { e, mu }) {
  const { p, v, w } = ball;
  p[0] += nx * pen; p[1] += ny * pen; p[2] += nz * pen;
  const vn = v[0] * nx + v[1] * ny + v[2] * nz;
  if (vn >= 0) return;
  const jn = -(1 + (vn < -120 ? e : 0)) * vn;
  // slip of the ball's surface at the contact point: v + w × (-r n), tangential part
  let ux = v[0] - R * (w[1] * nz - w[2] * ny) - vn * nx;
  let uy = v[1] - R * (w[2] * nx - w[0] * nz) - vn * ny;
  let uz = v[2] - R * (w[0] * ny - w[1] * nx) - vn * nz;
  const u = len3(ux, uy, uz);
  const f = u > 1e-9 ? -Math.min(u / 3.5, mu * jn) / u : 0; // 3.5: linear + spin response
  ux *= f; uy *= f; uz *= f;
  v[0] += jn * nx + ux; v[1] += jn * ny + uy; v[2] += jn * nz + uz;
  const c = -2.5 / R;
  w[0] += c * (ny * uz - nz * uy); w[1] += c * (nz * ux - nx * uz); w[2] += c * (nx * uy - ny * ux);
}

// Two steel balls of equal mass meeting.
function collide(a, b) {
  const n = [0, 1, 2].map((i) => b.p[i] - a.p[i]), d = len3(...n);
  if (d >= 2 * R || d === 0) return;
  let vn = 0;
  for (const i of [0, 1, 2]) {
    n[i] /= d;
    a.p[i] -= n[i] * (R - d / 2); b.p[i] += n[i] * (R - d / 2);
    vn += (b.v[i] - a.v[i]) * n[i];
  }
  if (vn >= 0) return;
  const j = -(1 + (vn < -20 ? 0.9 : 0)) * vn / 2;
  for (const i of [0, 1, 2]) { a.v[i] -= j * n[i]; b.v[i] += j * n[i]; }
}

export function step(g) {
  const { tilt, log } = g;
  const live = g.state === 'playing';
  if (live && g.tick % HOLD === 0) for (const t of g.target) log.push(Math.max(-FINE, Math.min(FINE, Math.round(t * FINE))) || 0);
  for (const i of [0, 1]) tilt[i] += ((live ? log.at(i - 2) / FINE : 0) * MAX_TILT - tilt[i]) * FOLLOW;
  if (g.state === 'ready' || g.state === 'won' || g.state === 'lost') return;
  if (live) g.time += DT;

  // A ball that has reached its goal is parked there, out of the way.
  const active = g.balls.filter((b) => !b.done);
  for (const b of active) moveBall(g, b);
  if (active.length === 2) collide(...active);

  if (g.state !== 'playing') return;
  for (const b of active) {
    // Progress: furthest point of its route touched, without skipping far ahead
    if (g.tick % 8 === 0) for (let s = b.progress; s <= Math.min(routeLength, b.progress + 300); s += 10) {
      const [x, y] = pointAt(b.reverse ? routeLength - s : s);
      if (len2(b.p[0] - x, b.p[1] - y) < 24) b.progress = s;
    }
    if (len2(b.p[0] - b.goal[0], b.p[1] - b.goal[1]) < 22) { b.done = true; b.progress = routeLength; b.v = [0, 0, 0]; b.w = [0, 0, 0]; }
  }
  g.tick++;
  if (g.balls.every((b) => b.done)) g.state = 'won';
}

// Play a recorded run again. The result has state 'won' and the time only if the recording really gets there.
export function replay(mode, log, dust = false) {
  const g = createGame(mode, dust);
  g.state = 'playing';
  for (let i = 0; i + 1 < log.length && g.state === 'playing'; i += 2) {
    g.target = [log[i] / FINE, log[i + 1] / FINE];
    for (let n = 0; n < HOLD && g.state === 'playing'; n++) step(g);
  }
  return g;
}

function wallDistance([ax, ay, bx, by], x, y) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  const ex = x - ax - t * dx, ey = y - ay - t * dy;
  return { ex, ey, d: len2(ex, ey) };
}

// A grain takes some of the speed towards it: hit head-on the ball slows, hit off-centre it also turns.
// The fixed part makes a slow ball stumble more than a fast one.
function hitGrains(g, { p, v, w }) {
  for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) {
    for (const k of cells.get(cellOf(p[0] + i * CELL, p[1] + j * CELL)) ?? []) {
      const [x, y, size] = grains[k], dx = p[0] - x, dy = p[1] - y, d = len2(dx, dy);
      if (d * d > 2 * R * size || g.crushed.has(k)) continue; // the ball's underside clears it
      g.crushed.add(k);
      const nx = dx / (d || 1), ny = dy / (d || 1), into = -(v[0] * nx + v[1] * ny);
      if (into <= 0) continue;
      const kick = Math.min(into, 0.13 * size * into + 4 * size);
      // Split into braking (along the motion) and a sideways knock, which counts for more.
      const speed = len2(v[0], v[1]), fx = v[0] / speed, fy = v[1] / speed;
      const brake = BRAKE * kick * (nx * fx + ny * fy), knock = KNOCK * kick * (ny * fx - nx * fy);
      const cx = brake * fx - knock * fy, cy = brake * fy + knock * fx;
      v[0] += cx; v[1] += cy;
      w[0] -= cy / R; w[1] += cx / R; // it keeps rolling
    }
  }
}

function moveBall(g, b) {
  const { p, v, w } = b, { tilt } = g;
  const sx = sin(tilt[0]), sy = sin(tilt[1]);
  v[0] += G * sx * DT; v[1] += G * sy * DT; v[2] -= G * Math.sqrt(1 - sx * sx - sy * sy) * DT;
  for (const i of [0, 1, 2]) p[i] += v[i] * DT;

  if (p[2] < -14) { // through the board: nothing left to touch, just drop into the box
    g.state = 'falling';
    if (p[2] < -200) { p[2] = -200; g.state = 'lost'; }
    return;
  }

  // Outer frame and walls
  if (p[2] > 0) {
    if (p[0] < -HX + R) contact(b, 1, 0, 0, -HX + R - p[0], WALL);
    if (p[0] > HX - R) contact(b, -1, 0, 0, p[0] - HX + R, WALL);
    if (p[1] < -HY + R) contact(b, 0, 1, 0, -HY + R - p[1], WALL);
    if (p[1] > HY - R) contact(b, 0, -1, 0, p[1] - HY + R, WALL);
    for (let i = 0; i < W.length; i++) {
      const [x0, x1, y0, y1] = near[i];
      if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1) continue;
      const { ex, ey, d } = wallDistance(W[i], p[0], p[1]);
      if (d < REACH && d > 0) contact(b, ex / d, ey / d, 0, REACH - d, WALL);
    }
  }

  // Floor, or the rim of a hole once the ball's centre has passed its edge
  const hole = H.find(([x, y]) => len2(p[0] - x, p[1] - y) < holeRadius);
  if (!hole) {
    if (p[2] < R) {
      contact(b, 0, 0, 1, R - p[2], FLOOR);
      const s = len2(v[0], v[1]);
      const keep = s > 0 ? Math.max(0, 1 - ROLLING * G * DT / s) : 0;
      v[0] *= keep; v[1] *= keep; w[0] *= keep; w[1] *= keep; w[2] *= 1 - 1.5 * DT;
    }
    if (g.dust && p[2] < R + 1) hitGrains(g, b);
  } else {
    const ox = p[0] - hole[0], oy = p[1] - hole[1], d = len2(ox, oy) || 1e-9;
    if (p[2] > 0) {
      const gap = holeRadius - d, dist = len2(gap, p[2]);
      if (dist < R) contact(b, -ox / d * gap / dist, -oy / d * gap / dist, p[2] / dist, R - dist, RIM);
    } else if (d > holeRadius - R) {
      contact(b, -ox / d, -oy / d, 0, d - holeRadius + R, RIM);
    }
    if (p[2] < 0 && g.state === 'playing') g.state = 'falling';
  }
}

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { floor, holes, holeRadius, walls, wallWidth, wallHeight, frames, route, finish } from './level.js';
import { createGame, reset, step, replay, routeLength, R, DT } from './physics.js';
import { createInput, DEFAULTS } from './input.js';
import { createVR } from './vr.js';
import { createDust } from './dust.js';
import { createScores, secs } from './scores.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const S = 0.01; // level units → scene units
const CX = (floor.x0 + floor.x1) / 2, CY = (floor.y0 + floor.y1) / 2;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);
renderer.domElement.setAttribute('aria-label', '3D model of the labyrinth game');

const scene = new THREE.Scene();
scene.background = new THREE.Color('#d9d6cf');
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;

const sun = new THREE.DirectionalLight('#fff3df', 2.1);
sun.position.set(-6, 14, -5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.01;
scene.add(sun);

// ---------- materials ----------
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Pine: grain lines running along u.
const woodMap = canvasTexture(1024, 256, (g, w, h) => {
  g.fillStyle = '#c08a5e'; g.fillRect(0, 0, w, h);
  for (let y = 4; y < h - 4; y += 7 + rnd() * 13) {
    const a = 1 + Math.floor(rnd() * 2), p = rnd() * 6.28, amp = 1 + rnd() * 2;
    g.strokeStyle = `rgba(140,82,44,${0.25 + rnd() * 0.4})`;
    g.lineWidth = 1 + rnd() * 2.6;
    g.beginPath();
    for (let x = 0; x <= w; x += 16) g.lineTo(x, y + amp * Math.sin((x / w) * 6.2832 * a + p));
    g.stroke();
  }
});
const FW = floor.x1 - floor.x0, FH = floor.y1 - floor.y0;
const boardMap = canvasTexture(2028, 1696, (g, w, h) => {
  g.fillStyle = '#c4935f'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 60000; i++) {
    g.fillStyle = rnd() > 0.5 ? 'rgba(255,232,196,.10)' : 'rgba(110,66,34,.10)';
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 6, 1 + rnd() * 2);
  }
  // Printed guide line, start arrow and finish star
  g.scale(w / FW, h / FH); g.translate(-floor.x0, -floor.y0);
  g.strokeStyle = g.fillStyle = '#3a2a20'; g.lineWidth = 3; g.lineCap = 'round';
  g.beginPath(); g.moveTo(...route[0]);
  for (let i = 1; i < route.length - 1; i++) g.arcTo(...route[i], ...route[i + 1], 11);
  g.lineTo(...route.at(-1)); g.stroke();
  for (const x of [541, 553]) {
    g.beginPath(); g.moveTo(x, 52); g.lineTo(x + 12, 43); g.lineTo(x + 8, 52); g.lineTo(x + 12, 61); g.fill();
  }
  g.lineWidth = 4;
  for (let i = 0; i < 4; i++) {
    const c = 13 * Math.cos((i * Math.PI) / 4), d = 13 * Math.sin((i * Math.PI) / 4);
    g.beginPath(); g.moveTo(finish[0] - c, finish[1] - d); g.lineTo(finish[0] + c, finish[1] + d); g.stroke();
  }
});
boardMap.repeat.set(1 / FW, 1 / FH); // extruded shapes use raw coordinates as UVs
boardMap.offset.set(0.5, 0.5);

const wood = new THREE.MeshStandardMaterial({ map: woodMap, roughness: 0.65 });
const board = new THREE.MeshStandardMaterial({ map: boardMap, roughness: 0.6 });
const boardEdge = new THREE.MeshStandardMaterial({ color: '#6d4a2e', roughness: 0.9 });
const dark = new THREE.MeshStandardMaterial({ color: '#120d0a', roughness: 1, envMapIntensity: 0 });
const black = new THREE.MeshStandardMaterial({ color: '#17171a', roughness: 0.32 });
const white = new THREE.MeshStandardMaterial({ color: '#efece4', roughness: 0.4 });
const wallPaint = black.clone();
const dust = createDust(renderer);
dust.cover(board); dust.cover(wallPaint);

// ---------- geometry (level units; z is up inside this group) ----------
const game = new THREE.Group();
game.scale.setScalar(S);
game.rotation.x = -Math.PI / 2;
scene.add(game);
const px = (x) => x - CX, py = (y) => CY - y;

// Real gimbal: the ring tilts left/right inside the box, the tray tilts up/down inside the ring.
const pinZ = 24;
function pivot(parent) {
  const outer = new THREE.Group(), inner = new THREE.Group();
  outer.position.z = pinZ; inner.position.z = -pinZ;
  outer.add(inner); parent.add(outer);
  return { outer, inner };
}
const ringPivot = pivot(game), trayPivot = pivot(ringPivot.inner);
const ringGroup = ringPivot.inner, trayGroup = trayPivot.inner;

function add(geo, mat, parent = game) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

// Playing surface with real holes cut through it.
const T = 14;
{
  const s = new THREE.Shape();
  s.moveTo(px(floor.x0), py(floor.y0));
  s.lineTo(px(floor.x1), py(floor.y0));
  s.lineTo(px(floor.x1), py(floor.y1));
  s.lineTo(px(floor.x0), py(floor.y1));
  s.closePath();
  for (const [x, y] of holes) {
    const h = new THREE.Path();
    h.absarc(px(x), py(y), holeRadius, 0, Math.PI * 2);
    s.holes.push(h);
  }
  add(new THREE.ExtrudeGeometry(s, { depth: T, bevelEnabled: false, curveSegments: 48 }), [board, boardEdge], trayGroup)
    .position.z = -T;
}

// Walls: rounded strips, one per straight segment; round ends overlap at corners.
function strip([ax, ay], [bx, by]) {
  const bevel = 5, r = wallWidth / 2 - bevel;
  const len = Math.hypot(bx - ax, by - ay);
  const s = new THREE.Shape();
  s.absarc(0, 0, r, Math.PI / 2, Math.PI * 1.5);
  s.absarc(len, 0, r, -Math.PI / 2, Math.PI / 2);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: wallHeight - bevel, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 6, curveSegments: 14,
  });
  return geo.rotateZ(Math.atan2(ay - by, bx - ax)).translate(px(ax), py(ay), 0);
}
// One mesh for all walls keeps the draw count low, which matters on a headset.
add(mergeGeometries(walls.flatMap((w) => w.slice(1).map((p, i) => strip(w[i], p)))), wallPaint, trayGroup);

// Wooden plank between two corners, grain along its longest side.
function plank(x0, y0, x1, y1, bottom, top, mat = wood, parent = game) {
  const dx = x1 - x0, dy = y1 - y0, dz = top - bottom;
  const geo = new THREE.BoxGeometry(dx, dy, dz);
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  const alongX = dx > dy, off = rnd(), offU = rnd();
  for (let i = 0; i < p.count; i++) {
    const along = alongX ? p.getX(i) : p.getY(i);
    const side = alongX ? p.getY(i) : p.getX(i);
    const across = Math.abs(n.getZ(i)) > 0.5 ? side : p.getZ(i) + side;
    uv.setXY(i, along / 520 + offU, across / 110 + off);
  }
  add(geo, mat, parent).position.set(px((x0 + x1) / 2), py((y0 + y1) / 2), (top + bottom) / 2);
}
function frame({ x0, y0, x1, y1, t, top, bottom }, parent, overhang = 0) {
  plank(x0 - t - overhang, y0 - t, x1 + t + overhang, y0, bottom, top, wood, parent);
  plank(x0 - t - overhang, y1, x1 + t + overhang, y1 + t, bottom, top, wood, parent);
  plank(x0 - t, y0, x0, y1, bottom, top, wood, parent);
  plank(x1, y0, x1 + t, y1, bottom, top, wood, parent);
}
const { tray, ring, box } = frames;
frame(tray, trayGroup);
frame(ring, ringGroup);
frame(box, game, 6);
plank(box.x0, box.y0, box.x1, box.y1, box.bottom, box.bottom + 10, dark); // base under the holes
// Dark lining so the holes look into an unlit box.
const L = 4, liningTop = -T - 24;
plank(box.x0, box.y0, box.x1, box.y0 + L, box.bottom, liningTop, dark);
plank(box.x0, box.y1 - L, box.x1, box.y1, box.bottom, liningTop, dark);
plank(box.x0, box.y0, box.x0 + L, box.y1, box.bottom, liningTop, dark);
plank(box.x1 - L, box.y0, box.x1, box.y1, box.bottom, liningTop, dark);

// Pivot pins: ring ↔ box at top and bottom, tray ↔ ring at left and right.
const pinX = 493, pinY = 424;
function pin(x, y, len, alongX, parent = game) {
  const m = add(new THREE.CylinderGeometry(9, 9, len, 24), white, parent);
  m.position.set(px(x), py(y), pinZ);
  if (alongX) m.rotation.z = Math.PI / 2;
}
pin(pinX, (box.y0 + ring.y0 - ring.t) / 2, 16, false);
pin(pinX, (box.y1 + ring.y1 + ring.t) / 2, 16, false);
pin((tray.x0 - tray.t + ring.x0) / 2, pinY, 16, true, ringGroup);
pin((tray.x1 + tray.t + ring.x1) / 2, pinY, 16, true, ringGroup);

// Ribbed knobs on the front and right side.
function knob(x, y, alongX) {
  const s = new THREE.Shape(), N = 240;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2, r = 53 + 1.6 * Math.cos(a * 40);
    s[i ? 'lineTo' : 'moveTo'](r * Math.cos(a), r * Math.sin(a));
  }
  const g = new THREE.Group(), mount = new THREE.Group();
  mount.add(g);
  add(new THREE.ExtrudeGeometry(s, { depth: 42, bevelSize: 3, bevelThickness: 3, bevelSegments: 3 }), black, g);
  const axle = add(new THREE.CylinderGeometry(12, 12, 20, 24), black, g);
  axle.rotation.x = Math.PI / 2;
  mount.position.set(px(x), py(y), -95);
  mount.rotation.set(alongX ? 0 : Math.PI / 2, alongX ? Math.PI / 2 : 0, 0);
  game.add(mount);
  return g;
}
const knobX = knob(pinX, box.y1 + box.t + 9, false);
const knobY = knob(box.x1 + box.t + 9, pinY, true);

// Steel ball. Faint streaks in the finish make its spin visible.
const steelMap = canvasTexture(512, 256, (g, w, h) => {
  g.fillStyle = '#404040'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    g.strokeStyle = `rgba(255,255,255,${rnd() * 0.22})`; g.lineWidth = 1 + rnd() * 2;
    const x = rnd() * w, y = rnd() * h;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd() * 90 - 45, y + rnd() * 40 - 20); g.stroke();
  }
});
steelMap.colorSpace = THREE.NoColorSpace;
trayGroup.add(dust.grains);
const ballMeshes = ['#dfe3e8', '#e09a3a'].map((color) => add(new THREE.SphereGeometry(R, 48, 32),
  new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: 0.75, roughnessMap: steelMap, envMapIntensity: 2.2 }), trayGroup));
const [ball] = ballMeshes; // steel; the second one is brass and only used in insane mode

// Table
const table = new THREE.Mesh(
  new THREE.PlaneGeometry(60, 60),
  new THREE.ShadowMaterial({ opacity: 0.22 }), // only the shadow, so it blends into the background
);
table.rotation.x = -Math.PI / 2;
table.position.y = box.bottom * S - 0.005;
table.receiveShadow = true;
scene.add(table);

// ---------- camera ----------
const FOV = 32;
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.minDistance = 3;
controls.maxDistance = 90;

// Left button and one finger steer the board; right button / two fingers move the camera.
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };

const views = { angled: new THREE.Vector3(0, 1, 0.55), top: new THREE.Vector3(0, 1, 0.0001) };
let current = 'angled', touched = false, dirty = true;
renderer.domElement.addEventListener('wheel', () => { touched = true; }, { passive: true });
renderer.domElement.addEventListener('pointerdown', (e) => { if (e.button === 2 || !e.isPrimary) touched = true; });

const corners = [];
for (const x of [box.x0 - 40, box.x1 + 90]) for (const y of [box.y0 - 40, box.y1 + 90]) for (const z of [box.bottom, box.top])
  corners.push(new THREE.Vector3(px(x) * S, z * S, -py(y) * S));

function setView(name) {
  current = name; touched = false;
  controls.target.set(0, name === 'top' ? 0 : -0.6, 0);
  // Back away until every corner of the box (knobs included) is inside the view.
  const dir = views[name].clone().normalize(), v = new THREE.Vector3();
  for (let dist = 8; dist < 85; dist += 0.25) {
    camera.position.copy(dir).multiplyScalar(dist).add(controls.target);
    controls.update();
    camera.updateMatrixWorld();
    if (corners.every((c) => { v.copy(c).project(camera); return Math.abs(v.x) < 0.94 && Math.abs(v.y) < 1 - 150 / innerHeight; })) break;
  }
}
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { setView(b.dataset.view); b.blur(); });

function resize() {
  if (renderer.xr.isPresenting) return; // the headset decides the size
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  dirty = true;
  if (!touched) setView(current); // keep the whole game in frame until the user moves it
}
addEventListener('resize', resize);
if (location.hash === '#top') current = 'top';
resize();
renderer.shadowMap.autoUpdate = false;
controls.addEventListener('change', () => { dirty = true; });

// ---------- game ----------
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return { ...d, ...JSON.parse(localStorage.getItem(k)) }; } catch { return { ...d }; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
const settings = store.get('labyrinth.settings', DEFAULTS);
const boardName = () => (vr.active ? 'vr' : sim.mode) + (sim.dust ? '-dust' : ''); // which leaderboard this run counts for
const bestKey = () => `labyrinth.best.${boardName()}`.replace('.normal', '').replace('-', '.');
const loadBest = () => store.get(bestKey(), { percent: 0, time: null });
const sim = createGame('normal', !!settings.dust);
let best;
const dialog = $('settings');
const scores = createScores($('leaderboard'), { rules: RULES, store });
const openDialog = () => document.querySelector('dialog[open]');
let endedAt = 0, shownState = '';

function start() {
  if (openDialog() || sim.state === 'playing' || sim.state === 'falling') return;
  if (sim.state !== 'ready') {
    if (performance.now() - endedAt < 500) return; // don't restart on a key meant for the last attempt
    reset(sim);
  }
  sim.state = 'playing';
}
function restart() { reset(sim); input.release(); dirty = true; }
const vr = createVR({
  renderer, scene, camera, unit: S, settings,
  onTrigger() { input.takeVR(); start(); },
  onEnter() { openDialog()?.close(); controls.enabled = false; setMode('normal'); },
  onExit() {
    controls.enabled = true; camera.fov = FOV; touched = false;
    setMode('normal'); resize();
    if (scores.waiting) scores.open(boardName());
  },
});
trayGroup.add(vr.cage);
renderer.xr.enabled = true;
navigator.xr?.isSessionSupported('immersive-vr').then((ok) => { $('enter-vr').hidden = !ok; }, () => {});
$('enter-vr').addEventListener('click', async (e) => {
  e.currentTarget.blur();
  try { await vr.enter(); } catch { $('message').textContent = 'VR could not start. Check that the headset is connected, then try again.'; }
});
const input = createInput(renderer.domElement, settings, { onStart: start, onRestart: restart });
function setMode(mode) {
  sim.mode = mode; best = loadBest(); shownState = '';
  $('insane').setAttribute('aria-pressed', mode === 'insane');
  restart();
}
best = loadBest();
$('insane').addEventListener('click', (e) => { setMode(sim.mode === 'insane' ? 'normal' : 'insane'); e.currentTarget.blur(); });
$('restart').addEventListener('click', (e) => { restart(); e.currentTarget.blur(); });

const share = (balls) => Math.floor((100 * balls.reduce((sum, b) => sum + b.progress, 0)) / (routeLength * balls.length));
const percent = () => share(sim.balls);
const coarse = matchMedia('(pointer: coarse)').matches;
const HOW = coarse ? 'Drag on the screen to tilt the board.' : 'Tilt with the arrow keys, a gamepad stick, or click and steer with the mouse.';
function hud() {
  $('time').textContent = secs(sim.time);
  $('progress').textContent = sim.balls.map((b) => `${share([b])}%`).join(' + ');
  if (sim.state === shownState) return;
  shownState = sim.state;
  if (sim.state === 'lost' || sim.state === 'won') {
    endedAt = performance.now();
    if (percent() > best.percent) best.percent = percent();
    if (sim.state === 'won' && (best.time === null || sim.time < best.time)) best.time = sim.time;
    store.set(bestKey(), best);
    if (sim.state === 'won') {
      scores.finished(boardName(), sim);
      if (!vr.active) { input.release(); scores.open(boardName()); }
    }
  }
  const again = coarse ? 'Tap to try again.' : 'Press an arrow key, push the stick or click to try again.';
  $('message').textContent = {
    ready: sim.mode === 'insane' ? 'Steel ball to the star, brass ball to the start arrow. Lose one and it is over.' : HOW,
    playing: '', falling: '',
    lost: `The ${sim.mode === 'insane' ? (sim.balls[0].p[2] < 0 ? 'steel ' : 'brass ') : ''}ball fell in at ${percent()}%. ${again}`,
    won: `You made it in ${secs(sim.time, 2)}. ${again}`,
  }[sim.state];
  $('best').textContent = best.time !== null ? secs(best.time) : `${best.percent}%`;
}

for (const el of dialog.querySelectorAll('input, select')) {
  const show = () => { el.value = settings[el.name]; if (el.type === 'range') $(`${el.name}-value`).textContent = `${settings[el.name]}${el.dataset.unit}`; };
  el.addEventListener('input', () => { settings[el.name] = el.type === 'range' ? Number(el.value) : el.value; store.set('labyrinth.settings', settings); show(); });
  dialog.addEventListener('defaults', show);
  show();
}
$('open-scores').addEventListener('click', () => { input.release(); scores.open(boardName()); });
function showDust() { $('dust').textContent = settings.dust ? 'Wipe off dust' : 'Sprinkle dust'; }
$('dust').addEventListener('click', (e) => {
  settings.dust = !settings.dust; store.set('labyrinth.settings', settings);
  sim.dust = settings.dust; setMode(sim.mode); // grains change how the ball rolls, so this starts a new run
  showDust(); e.currentTarget.blur();
});
showDust();
$('open-settings').addEventListener('click', () => { input.release(); dialog.showModal(); });
$('defaults').addEventListener('click', () => {
  Object.assign(settings, DEFAULTS); store.set('labyrinth.settings', settings); dialog.dispatchEvent(new Event('defaults'));
});

const spin = new THREE.Quaternion(), axis = new THREE.Vector3(), eye = new THREE.Vector3();
function vrText() {
  const how = 'Lean the controller to tilt the board';
  return {
    ready: ['Hold the controller level, pull the trigger', how],
    playing: [`${secs(sim.time)}   ${percent()}%`, how],
    falling: ['Falling!', ' '],
    lost: [`You fell in at ${percent()}%`, 'Pull the trigger to try again'],
    won: [`You made it in ${secs(sim.time, 2)}`, 'Leave VR to save it, trigger to replay'],
  }[sim.state];
}
function draw() {
  ringPivot.outer.rotation.y = sim.tilt[0];
  trayPivot.outer.rotation.x = -sim.tilt[1];
  knobX.rotation.z = -sim.tilt[0] * 12;
  knobY.rotation.z = -sim.tilt[1] * 12;
  ballMeshes.forEach((mesh, i) => {
    mesh.visible = !!sim.balls[i] && !vr.active;
    if (sim.balls[i]) mesh.position.set(...sim.balls[i].p);
  });
  vr.cage.position.copy(ball.position); vr.cage.quaternion.copy(ball.quaternion);
  if (vr.active) vr.follow(trayGroup.localToWorld(eye.copy(ball.position)), sim.balls[0].p, ...vrText());
  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);
}

let last = performance.now(), left = 0;
renderer.setAnimationLoop((now, frame) => {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  if (!vr.active) controls.update();
  else input.setVR(vr.read(frame));
  sim.target = input.read(dt);
  const running = sim.state === 'playing' || sim.state === 'falling';
  if (!vr.paused && !(running && openDialog())) { // the game pauses while a window is open
    for (left += dt; left >= DT; left -= DT) {
      step(sim);
      sim.balls.forEach(({ w }, i) => {
        const rate = Math.hypot(...w);
        if (rate < 1e-3 || sim.state === 'ready') return;
        spin.setFromAxisAngle(axis.set(...w).divideScalar(rate), rate * DT);
        ballMeshes[i].quaternion.premultiply(spin);
      });
    }
  }
  hud();
  if (dust.settle(sim.dust, dt)) dirty = true;
  if (sim.dust) dust.follow(sim);
  // Draw only when something moves.
  const moving = sim.state === 'playing' || sim.state === 'falling' || Math.hypot(...sim.tilt) > 1e-5;
  if (dirty || moving || vr.active) { dirty = false; draw(); }
});
if (DEBUG) Object.assign(window, { sim, scores, dust, settings, camera, controls, renderer, scene, vr, replay, step, reset });

// VR: the player's head sits at the centre of the ball. The view follows the ball but stays
// upright, while a steel wire cage rolls around it. Leaning a controller leans the board.
import * as THREE from 'three';
import { floor, holes, holeRadius, walls, wallWidth, route, finish } from './level.js';
import { R } from './physics.js';

const BALL_METRES = 1.2; // the ball's radius as the player experiences it
const FW = floor.x1 - floor.x0, FH = floor.y1 - floor.y0;

// How far the controller has turned since `neutral`.
export function turnSince(q, neutral, out = new THREE.Quaternion()) {
  return out.copy(neutral).invert().premultiply(q);
}
// Lean of that turn → board tilt [right, away], each -1..1. Twisting around the vertical does nothing,
// so it works whichever way the player faces. Full tilt at `fullDeg` degrees.
export function leanToTilt(turn, fullDeg) {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(turn);
  const side = Math.hypot(up.x, up.z);
  if (side < 1e-6) return [0, 0];
  const k = Math.min(1, THREE.MathUtils.radToDeg(Math.atan2(side, up.y)) / fullDeg) / side;
  return [up.x * k, -up.z * k];
}

// Geodesic steel cage with the ball's radius, in level units.
export function makeCage() {
  const p = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(R, 1), 1).attributes.position;
  const steel = new THREE.MeshStandardMaterial({ color: '#c9ced4', metalness: 1, roughness: 0.3 });
  const bars = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.28, 1, 8, 1, true), steel, p.count / 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), joints = new Map();
  for (let i = 0; i < p.count; i += 2) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1);
    for (const v of [a, b]) joints.set(v.toArray().map((c) => c.toFixed(2)).join(), v.clone());
    const len = a.distanceTo(b), mid = a.clone().add(b).multiplyScalar(0.5);
    q.setFromUnitVectors(Y, b.clone().sub(a).normalize());
    bars.setMatrixAt(i / 2, m.compose(mid, q, new THREE.Vector3(1, len, 1)));
  }
  const knots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.55, 12, 8), steel, joints.size);
  [...joints.values()].forEach((v, i) => knots.setMatrixAt(i, m.makeTranslation(v)));
  const cage = new THREE.Group();
  cage.add(bars, knots);
  for (const o of cage.children) { o.castShadow = true; o.frustumCulled = false; }
  return cage;
}

function canvasPlane(w, h, metres, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(metres, (metres * h) / w),
    new THREE.MeshBasicMaterial({ map, toneMapped: false, side: THREE.DoubleSide }));
  mesh.redraw = (...args) => { draw(c.getContext('2d'), w, h, ...args); map.needsUpdate = true; };
  return mesh;
}

// Small board held in the steering hand: shows both the tilt and where the ball is.
const MAP_W = 0.3;
function makeMap() {
  const top = canvasPlane(FW, FH, MAP_W, (g, w, h) => {
    g.fillStyle = '#d8b07c'; g.fillRect(0, 0, w, h);
    g.save(); g.translate(-floor.x0, -floor.y0);
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = '#6b4a30'; g.lineWidth = 5;
    g.beginPath(); for (const p of route) g.lineTo(...p); g.lineTo(...finish); g.stroke();
    g.fillStyle = '#15110e';
    for (const [x, y] of holes) { g.beginPath(); g.arc(x, y, holeRadius, 0, 7); g.fill(); }
    g.strokeStyle = '#26262b'; g.lineWidth = wallWidth;
    for (const wall of walls) { g.beginPath(); for (const p of wall) g.lineTo(...p); g.stroke(); }
    g.fillStyle = '#1f7a3f'; g.beginPath(); g.arc(...finish, 22, 0, 7); g.fill();
    g.restore();
  });
  top.redraw();
  top.rotation.x = -Math.PI / 2;
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 16, 12), new THREE.MeshBasicMaterial({ color: '#e0301e', toneMapped: false }));
  const map = new THREE.Group();
  map.add(top, dot);
  map.setBall = ([x, y]) => dot.position.set((x / FW) * MAP_W, 0.006, (-y / FW) * MAP_W);
  return map;
}

export function createVR({ renderer, scene, camera, unit, settings, onTrigger, onEnter, onExit }) {
  const cage = makeCage();
  cage.visible = false;

  // rig: at the ball, scaled so the ball is BALL_METRES in radius; everything inside is in metres.
  // room: the player's tracking space, shifted so the head starts at the ball's centre.
  const rig = new THREE.Group(), room = new THREE.Group();
  rig.scale.setScalar((R * unit) / BALL_METRES);
  rig.add(room);

  const map = makeMap();
  const panel = canvasPlane(1024, 300, 1, (g, w, h, big, small) => {
    g.fillStyle = '#26211d'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f6f4ef'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '600 76px system-ui, sans-serif'; g.fillText(big, w / 2, h * 0.34, w - 60);
    g.font = '500 48px system-ui, sans-serif'; g.fillText(small, w / 2, h * 0.72, w - 60);
  });
  rig.add(map, panel);
  // The text stands along the map's far edge, or floats ahead when no controller is tracked.
  function placePanel(parent) {
    if (panel.parent === parent && panel.userData.placed) return;
    parent.add(panel); panel.userData.placed = true;
    const onMap = parent === map;
    panel.scale.setScalar(onMap ? MAP_W : 0.66);
    panel.position.set(0, onMap ? 0.045 : -0.52, onMap ? -(MAP_W * FH) / FW / 2 - 0.02 : -0.8);
    panel.rotation.x = onMap ? -0.45 : -0.58;
  }

  const hands = [0, 1].map((i) => {
    const pointer = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i);
    const hand = { pointer, grip, side: null };
    room.add(pointer, grip);
    pointer.addEventListener('connected', (e) => { hand.side = e.data.handedness; });
    pointer.addEventListener('disconnected', () => { hand.side = null; });
    // Trigger: this hand steers from now on, and its current pose means "level".
    pointer.addEventListener('selectstart', () => { steering = hand; neutral = poseOf(hand).clone(); onTrigger(); });
    pointer.addEventListener('squeezestart', () => { centred = false; });
    return hand;
  });
  let steering = null, neutral = null, centred = false, label = '';
  const q = new THREE.Quaternion(), turn = new THREE.Quaternion(), v = new THREE.Vector3();
  const source = (h) => (h.grip.visible ? h.grip : h.pointer);
  const poseOf = (h) => source(h).getWorldQuaternion(q);

  // Put the head at the ball's centre, looking away across the board.
  function centre(frame) {
    const pose = frame.getViewerPose(renderer.xr.getReferenceSpace());
    if (!pose) return;
    const { position: p, orientation: o } = pose.transform;
    v.set(0, 0, -1).applyQuaternion(q.set(o.x, o.y, o.z, o.w));
    room.rotation.y = -Math.atan2(-v.x, -v.z);
    room.position.set(-p.x, -p.y, -p.z).applyQuaternion(room.quaternion);
    room.updateWorldMatrix(true, true);
    centred = true;
    neutral = null; // the room turned, so the old neutral pose no longer applies
  }

  renderer.xr.setReferenceSpaceType('local');
  renderer.xr.addEventListener('sessionstart', () => {
    steering = neutral = null; centred = false; label = '';
    scene.add(rig); room.add(camera);
    camera.near = 0.05;
    cage.visible = true;
    renderer.xr.getReferenceSpace()?.addEventListener?.('reset', () => { centred = false; });
    onEnter();
  });
  renderer.xr.addEventListener('sessionend', () => {
    camera.removeFromParent(); rig.removeFromParent();
    camera.near = 0.1; camera.scale.setScalar(1);
    cage.visible = false;
    onExit();
  });

  return {
    cage,
    get active() { return renderer.xr.isPresenting; },
    get paused() { return this.active && renderer.xr.getSession()?.visibilityState !== 'visible'; },
    async enter() {
      const session = await navigator.xr.requestSession('immersive-vr');
      try { await renderer.xr.setSession(session); } catch (e) { session.end(); throw e; }
    },
    // Board tilt from the steering hand, or null before a trigger has been pulled.
    read(frame) {
      if (!centred && frame) centre(frame);
      if (!steering) return null;
      const tracked = steering.grip.visible || steering.pointer.visible;
      if (!tracked) return [0, 0];
      neutral ??= poseOf(steering).clone();
      return leanToTilt(turnSince(poseOf(steering), neutral, turn), settings.vrAngle);
    },
    // Move the player to the ball; `at` is the ball's position in the scene.
    follow(at, boardPos, big, small) {
      rig.position.copy(at);
      rig.updateWorldMatrix(true, true);
      const hand = steering ?? hands.find((h) => h.side === 'right') ?? hands.find((h) => h.side);
      map.visible = !!hand && (hand.grip.visible || hand.pointer.visible);
      placePanel(map.visible ? map : rig);
      if (map.visible) {
        rig.worldToLocal(source(hand).getWorldPosition(map.position));
        map.position.y += 0.07;
        if (steering && neutral) turnSince(poseOf(hand), neutral, map.quaternion); else map.quaternion.identity();
        map.setBall(boardPos);
      }
      if (big + small !== label) { label = big + small; panel.redraw(big, small); }
    },
  };
}

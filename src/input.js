// Turns keyboard, gamepad, mouse and touch into one tilt target: [right, away], each -1..1.
export const DEFAULTS = { keySmoothing: 400, keyStrength: 70, padMode: 'left', deadZone: 12, vrAngle: 30, dustAmount: 45 };

// On/off keys → gradual tilt. `ms` is the time to reach 95 % of the target; 0 is instant.
export function filterStep(value, target, ms, dt) {
  return ms <= 0 ? target : value + (target - value) * (1 - Math.exp((-3 * dt * 1000) / ms));
}

// Stick position → tilt, with a round dead zone rescaled so movement starts from zero.
export function stickToTilt(x, y, deadZonePct) {
  const m = Math.hypot(x, y), dz = deadZonePct / 100;
  if (m <= dz) return [0, 0];
  const k = Math.min(1, (m - dz) / (1 - dz)) / m;
  return [x * k, -y * k];
}

// Which stick does what: 'left' or 'right' tilts the whole board with one stick;
// 'split' works like the two knobs: left stick = left/right, right stick = forward/back.
export function padToTilt(axes, mode, deadZonePct) {
  const [lx = 0, ly = 0, rx = 0, ry = 0] = axes;
  if (mode === 'split') return [stickToTilt(lx, 0, deadZonePct)[0], stickToTilt(0, ry, deadZonePct)[1]];
  return mode === 'right' ? stickToTilt(rx, ry, deadZonePct) : stickToTilt(lx, ly, deadZonePct);
}

const KEYS = {
  ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd',
};

export function createInput(canvas, settings, { onStart, onRestart }) {
  const held = new Set();
  const keyTilt = [0, 0];
  let device = 'keys', pointer = [0, 0], touch = null, stickArmed = true, padButtons = false;

  const inForm = (e) => e.target.closest?.('dialog, input');
  addEventListener('keydown', (e) => {
    if (inForm(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyR' && !e.repeat) return onRestart();
    const k = KEYS[e.code];
    if (!k) return;
    e.preventDefault();
    held.add(e.code); device = 'keys';
    if (!e.repeat) onStart();
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', () => { held.clear(); touch = null; pointer = [0, 0]; });

  const clamp = (v) => Math.max(-1, Math.min(1, v));
  const soften = (v) => Math.sign(v) * Math.abs(v) ** 1.3; // finer control near level
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.pointerType === 'mouse') { device = 'mouse'; aim(e); }
    else if (e.isPrimary) { device = 'touch'; touch = [e.clientX, e.clientY]; pointer = [0, 0]; }
    onStart();
  });
  function aim(e) {
    const r = Math.min(innerWidth, innerHeight) * 0.4;
    pointer = [clamp((e.clientX - innerWidth / 2) / r), clamp((innerHeight / 2 - e.clientY) / r)].map(soften);
  }
  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') { if (device === 'mouse') aim(e); }
    else if (touch && e.isPrimary) pointer = [clamp((e.clientX - touch[0]) / 90), clamp((touch[1] - e.clientY) / 90)].map(soften);
  });
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => {
    if (e.pointerType !== 'mouse' && e.isPrimary) { touch = null; pointer = [0, 0]; }
  });

  return {
    // Call once per frame; returns the tilt target.
    read(dt) {
      const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((p) => p?.connected) : [];
      const pad = pads.find((p) => p.axes.slice(0, 4).some((a) => Math.abs(a) > 0.3) || p.buttons.some((b) => b.pressed)) ?? pads[0];
      let stick = [0, 0];
      const dpad = [0, 0];
      if (pad) {
        stick = padToTilt(pad.axes, settings.padMode, settings.deadZone);
        const on = (i) => (pad.buttons[i]?.pressed ? 1 : 0);
        dpad[0] = on(15) - on(14); dpad[1] = on(12) - on(13);
        const moved = Math.hypot(...stick) > 0.15;
        if (moved) device = 'stick';
        if (dpad[0] || dpad[1]) device = 'keys';
        const press = on(0) || on(9) || dpad[0] || dpad[1];
        // A stick still held from the last attempt must return to centre before it can start a new one.
        if ((press && !padButtons) || (moved && stickArmed)) onStart();
        stickArmed = !moved; padButtons = !!press;
      }
      const dir = (k) => ([...held].some((c) => KEYS[c] === k) ? 1 : 0);
      const want = [clamp(dir('r') - dir('l') + dpad[0]), clamp(dir('u') - dir('d') + dpad[1])];
      for (const i of [0, 1]) keyTilt[i] = filterStep(keyTilt[i], (want[i] * settings.keyStrength) / 100, settings.keySmoothing, dt);
      return device === 'stick' ? stick : device === 'keys' ? [...keyTilt] : pointer;
    },
    // A VR controller steers after its trigger is pulled, until another device takes over.
    takeVR() { device = 'vr'; },
    setVR(tilt) { if (device === 'vr') pointer = tilt ?? [0, 0]; },
    release() { held.clear(); keyTilt[0] = keyTilt[1] = 0; pointer = [0, 0]; },
  };
}

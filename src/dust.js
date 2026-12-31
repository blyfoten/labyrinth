// Draws the dust: a fine layer the balls roll clean tracks through, and the grains from physics.js that
// knock them about. A grain disappears when it is crushed.
import * as THREE from 'three';
import { floor } from './level.js';
import { R, grains } from './physics.js';

const FW = floor.x1 - floor.x0, FH = floor.y1 - floor.y0;

// Uneven, clumpy coverage, tiled over the board.
function makeGrain() {
  const n = 512, c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d');
  g.fillStyle = '#707070'; g.fillRect(0, 0, n, n);
  const blob = (r, light, alpha) => {
    const x = Math.random() * n, y = Math.random() * n;
    for (const dx of [-n, 0, n]) for (const dy of [-n, 0, n]) { // repeats without a seam
      if (x + dx < -r || x + dx > n + r || y + dy < -r || y + dy > n + r) continue;
      const f = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      f.addColorStop(0, `rgba(${light},${light},${light},${alpha})`); f.addColorStop(1, `rgba(${light},${light},${light},0)`);
      g.fillStyle = f; g.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r);
    }
  };
  for (let i = 0; i < 160; i++) blob(15 + Math.random() * 45, i % 2 ? 255 : 0, 0.16);
  for (let i = 0; i < 26000; i++) {
    const v = Math.random() < 0.55 ? 255 : 0, s = 1 + Math.random() * 1.6;
    g.fillStyle = `rgba(${v},${v},${v},${0.25 + Math.random() * 0.5})`;
    g.fillRect(Math.random() * n, Math.random() * n, s, s);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

const AMOUNT = 0.5; // thickness of the fine layer

function makeGrains() {
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true, envMapIntensity: 0.6 }), grains.length);
  const at = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), size = new THREE.Vector3();
  const colors = ['#f4eee0', '#d3c19d', '#a58d68', '#857b6e', '#5f564c'].map((c) => new THREE.Color(c)), m = new THREE.Matrix4();
  grains.forEach(([x, y, s], i) => {
    q.setFromEuler(e.set(i, 2 * i, 3 * i));
    mesh.setMatrixAt(i, m.compose(at.set(x, y, 0.3 * s), q, size.setScalar(s)));
    mesh.setColorAt(i, colors[(i * 7) % colors.length]);
  });
  mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.visible = false;
  return mesh;
}

export function createDust(renderer) {
  // Where the balls have been: 1 = swept clean. Drawn on the GPU, one short stroke at a time.
  const tracks = new THREE.WebGLRenderTarget(1024, Math.round((1024 * FH) / FW), {
    format: THREE.RedFormat, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 8,
  });
  const reach = R * 0.6;
  const stroke = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    uniforms: { a: { value: new THREE.Vector2() }, b: { value: new THREE.Vector2() }, reach: { value: reach } },
    vertexShader: `uniform vec2 a, b; uniform float reach; varying vec2 at;
      void main() {
        at = (a + b) * .5 + position.xy * (abs(b - a) + 2. * reach);
        gl_Position = projectionMatrix * viewMatrix * vec4(at, 0., 1.);
      }`,
    fragmentShader: `uniform vec2 a, b; uniform float reach; varying vec2 at;
      void main() {
        vec2 d = b - a;
        float t = clamp(dot(at - a, d) / max(dot(d, d), 1e-6), 0., 1.);
        gl_FragColor = vec4(1. - smoothstep(reach * .4, reach, distance(at, a + t * d)));
      }`,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    depthTest: false, depthWrite: false,
  }));
  stroke.frustumCulled = false;
  const paper = new THREE.Scene(); paper.add(stroke);
  const above = new THREE.OrthographicCamera(-FW / 2, FW / 2, FH / 2, -FH / 2, -1, 1);

  function onTracks(draw) {
    const { autoClear } = renderer, xr = renderer.xr.enabled, target = renderer.getRenderTarget();
    renderer.autoClear = false; renderer.xr.enabled = false;
    renderer.setRenderTarget(tracks);
    draw();
    renderer.setRenderTarget(target);
    renderer.autoClear = autoClear; renderer.xr.enabled = xr;
  }

  const uniforms = {
    dustAmount: { value: 0 }, dustGrain: { value: makeGrain() }, dustTracks: { value: tracks.texture },
    dustSize: { value: new THREE.Vector2(FW, FH) }, dustColor: { value: new THREE.Color('#e4ded2') },
  };
  const last = [];
  const mesh = makeGrains(), whole = mesh.instanceMatrix.array.slice(), gone = new THREE.Matrix4().makeScale(0, 0, 0);
  let crushed = null, hidden = 0;
  function fresh() {
    onTracks(() => { renderer.setClearColor(0, 0); renderer.clear(); });
    last.length = 0; hidden = 0;
    mesh.instanceMatrix.array.set(whole); mesh.instanceMatrix.addUpdateRange(0, whole.length); mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    // Lets dust settle on the upward faces of a material used on the tray.
    cover(material) {
      material.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, uniforms);
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vDust;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDust = vec3(position.xy, normal.z);');
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', `#include <common>
            varying vec3 vDust;
            uniform float dustAmount; uniform sampler2D dustGrain, dustTracks; uniform vec2 dustSize; uniform vec3 dustColor;`)
          .replace('#include <map_fragment>', `#include <map_fragment>
            float dust = 0.;
            if (dustAmount > 0.) {
              float grain = texture2D(dustGrain, vDust.xy / 330.).r;
              float swept = texture2D(dustTracks, vDust.xy / dustSize + .5).r;
              dust = dustAmount * smoothstep(1. - dustAmount, 1.6 - dustAmount, grain + .25);
              float ridge = smoothstep(.02, .25, swept) * (1. - smoothstep(.25, .6, swept)); // pushed aside by the ball
              dust = min(dust * (1. + .7 * ridge) * (1. - .93 * smoothstep(.3, .8, swept)), .92) * smoothstep(.5, .95, vDust.z);
              diffuseColor.rgb = mix(diffuseColor.rgb, dustColor, dust);
            }`)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 1., dust);');
      };
    },
    grains: mesh,
    // Lets the dust fall and settle (or be wiped off) over about a second. Returns true while it changes.
    settle(on, dt) {
      const u = uniforms.dustAmount, amount = on ? AMOUNT : 0, d = amount - u.value;
      mesh.visible = on;
      if (!d) return false;
      u.value = Math.abs(d) < 0.004 ? amount : u.value + d * Math.min(1, dt * (d > 0 ? 3 : 8));
      mesh.position.z = on ? 120 * (1 - u.value / AMOUNT) ** 2 : 0;
      return true;
    },
    // Show what the balls have done to the dust. Every new run starts with an untouched layer.
    follow(game) {
      if (game.crushed !== crushed) { crushed = game.crushed; fresh(); }
      if (crushed.size > hidden) {
        let i = 0;
        for (const k of crushed) if (i++ >= hidden) { mesh.setMatrixAt(k, gone); mesh.instanceMatrix.addUpdateRange(k * 16, 16); }
        hidden = crushed.size; mesh.instanceMatrix.needsUpdate = true;
      }
      if (game.state === 'playing') sweep(game.balls);
    },
  };

  // Sweep from each ball's previous position to where it is now.
  function sweep(balls) {
    balls.forEach(({ p }, i) => {
      const from = last[i];
      if (p[2] < R - 2 || p[2] > R + 1.5) { last[i] = null; return; } // over a hole or in the air
      if (from && Math.hypot(p[0] - from[0], p[1] - from[1]) < 1.5) return;
      last[i] = [p[0], p[1]];
      const { a, b } = stroke.material.uniforms;
      b.value.set(p[0], p[1]); a.value.set(...(from ?? p));
      onTracks(() => renderer.render(paper, above));
    });
  }
}

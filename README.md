# Labyrinth

A 3D version of the classic wooden tilt-board labyrinth, built with three.js. The holes, walls and
guide line are placed from measurements of a photo of a real board.

Play it at **https://labyrinth.cfor.se**

![Insane mode seen from above: a steel and a brass ball at opposite ends of the route](docs/insane.png)

## Modes

- **Normal:** roll the steel ball from the arrow to the star without dropping it in a hole.
- **Insane:** a second, brass ball runs the route backwards on the same tilt. Lose either one and it is over.
- **VR:** you sit inside the ball, in a steel cage that rolls around you. The *Enter VR* button appears
  when a WebXR headset is available. WebXR needs HTTPS (or localhost).

![VR view from inside the wire cage, with the hand-held map](docs/vr.png)

## Leaderboard

There is one list each for normal, VR and insane, and the same three again for runs with dust. After a finished run you can save the time under a name;
VR runs are offered for saving when you leave VR. Each name keeps its best time.

The browser sends a recording of the steering, not a time. The server replays it with the same physics and
measures the time itself, so made-up times are refused. It cannot tell whether a person or a program did the
steering, or whether a VR run was really played in a headset.

## Dust

*Sprinkle dust* covers the board with grainy dust. Each grain slows the ball and knocks it aside, then is
crushed, so a track that has been rolled is smooth. The grains lie in the same places every time, and every
run starts with a fresh layer.

## Controls

| Input | How it works |
|---|---|
| Keyboard | Arrow keys or WASD, smoothed into gradual tilt. R restarts |
| Gamepad | Left stick, right stick, or split (left stick: left/right, right stick: forward/back). A or Start begins |
| Mouse | Click to start, then the board tilts towards the pointer. Right-drag rotates the view, scroll zooms |
| Touch | Drag to tilt, let go to level the board |
| VR controller | Trigger starts and sets "level", then lean the controller. Grip re-centres the view |

Keyboard smoothing and strength, stick layout, dead zone and VR range are adjustable under *Settings*.

## Develop

```bash
npm ci
npm test
npm run build
```

The build bundles everything into one standalone page, written to `labyrinth.html` (open it directly)
and `public/index.html` (served by the container). Opened directly, the page works without the leaderboard.

| File | Contents |
|---|---|
| `src/level.js` | Measured positions of holes, walls, frames and route |
| `src/physics.js` | Rolling, spin, collisions, hole rims, grains of dust, scoring and replay. No rendering, so it runs in Node |
| `src/input.js` | Keyboard, gamepad, mouse and touch to board tilt |
| `src/vr.js` | WebXR view, cage, hand-held map and controller tilt |
| `src/dust.js` | Dust layer and the tracks through it |
| `src/scores.js` | Leaderboard window and saving a run |
| `src/main.js` | three.js scene, camera and game loop |
| `server/server.js` | Serves the page and `/api/scores` |

A replay must give exactly the same result in every browser and on the server. `src/physics.js` therefore only
uses arithmetic and `Math.sqrt`, never `Math.sin` and similar, whose last digits differ between browsers.

`node build.mjs --debug <file>` writes a copy that exposes the game state on `window` for browser tests.

## Host

`docker-compose.yml` runs the server on `172.17.0.1:3170`, behind a reverse proxy that sets `X-Real-IP`
(used to limit submissions to 10 a minute per address).

```bash
npm run build
mkdir -p data
docker compose up -d
```

Later builds of the page go live without a restart. After a change to `src/physics.js`, `src/level.js` or
`server/`, also run `docker compose restart`; until then the server refuses times from the new page.

Times are stored in `data/scores.json`. To remove an entry, delete it from that file; no restart is needed.

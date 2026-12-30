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
and `public/index.html` (served by the container).

| File | Contents |
|---|---|
| `src/level.js` | Measured positions of holes, walls, frames and route |
| `src/physics.js` | Rolling, spin, collisions, hole rims and scoring. No rendering, so it runs in Node |
| `src/input.js` | Keyboard, gamepad, mouse and touch to board tilt |
| `src/vr.js` | WebXR view, cage, hand-held map and controller tilt |
| `src/main.js` | three.js scene, camera and game loop |

`node build.mjs --debug <file>` writes a copy that exposes the game state on `window` for browser tests.

## Host

`docker-compose.yml` serves `public/` with nginx on `172.17.0.1:3170`, behind a reverse proxy.
Run `npm run build` first; later builds go live without restarting the container.

```bash
docker compose up -d
```

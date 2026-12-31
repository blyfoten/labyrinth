import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, cleanName } from '../server/server.js';
import { rules } from '../server/rules.js';
import { replay } from '../src/physics.js';
import { autopilot } from './autopilot.js';

const won = autopilot();
const dir = mkdtempSync(join(tmpdir(), 'labyrinth-'));
const page = join(dir, 'index.html'); writeFileSync(page, '<p>game</p>');
const app = createApp({ dataDir: dir, page });
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${app.address().port}`;
test.after(() => { app.close(); app.closeAllConnections(); rmSync(dir, { recursive: true }); });

let visitor = 0; // each request comes from a new address unless a test says otherwise
async function post(data, ip = `10.0.0.${visitor++}`) {
  const r = await fetch(`${url}/api/scores`, { method: 'POST', headers: { 'x-real-ip': ip }, body: typeof data === 'string' ? data : JSON.stringify(data) });
  return { status: r.status, ...(await r.json()) };
}
const run = { board: 'normal', name: 'Ada', rules, log: won.log };

test('a recorded run plays back to exactly the same result', () => {
  assert.equal(won.state, 'won');
  const again = replay('normal', won.log);
  assert.equal(again.state, 'won'); assert.equal(again.time, won.time); assert.deepEqual(again.balls, won.balls);
});

test('the physics only uses arithmetic that is identical in every browser', () => {
  const code = readFileSync(new URL('../src/physics.js', import.meta.url), 'utf8').replace(/\/\/.*/g, '');
  const used = new Set([...code.matchAll(/Math\.(\w+)/g)].map((m) => m[1]));
  for (const f of used) assert.ok(['PI', 'sqrt', 'min', 'max', 'round', 'floor'].includes(f), `Math.${f}`);
  assert.ok(!code.includes('**'));
});

test('saves a finished run with the time the server measured', async () => {
  const r = await post({ ...run, time: 1 });
  assert.equal(r.status, 200); assert.equal(r.rank, 1);
  assert.ok(Math.abs(r.time - won.time) < 0.001);
  const scores = await (await fetch(`${url}/api/scores`)).json();
  assert.deepEqual(scores, { normal: [{ name: 'Ada', time: r.time }], vr: [], insane: [], 'normal-dust': [], 'vr-dust': [], 'insane-dust': [] });
});

test('keeps one entry per name, and separate boards', async () => {
  assert.equal((await post({ ...run, name: ' ADA ' })).scores.normal.length, 1);
  const r = await post({ ...run, name: 'Bo' });
  assert.equal(r.rank, 2, 'an equal time ranks behind the earlier one');
  assert.equal((await post({ ...run, board: 'vr', name: 'Bo' })).scores.vr.length, 1);
});

test('a dusty run is replayed with its grains, and has its own board', async () => {
  const dusty = autopilot(true);
  assert.equal(dusty.state, 'won'); assert.ok(dusty.crushed.size > 100); assert.notEqual(dusty.time, won.time);
  const r = await post({ ...run, board: 'normal-dust', log: dusty.log });
  assert.equal(r.status, 200); assert.ok(Math.abs(r.time - dusty.time) < 0.001);
  assert.equal((await post({ ...run, log: dusty.log })).status, 422);
  assert.equal((await post({ ...run, board: 'normal-dust' })).status, 422);
});

test('refuses runs that do not finish, are for another version or make no sense', async () => {
  const status = async (change) => (await post({ ...run, ...change })).status;
  assert.equal(await status({ log: won.log.slice(0, -400) }), 422);
  assert.equal(await status({ log: [] }), 422);
  assert.equal(await status({ board: 'insane' }), 422);
  assert.equal(await status({ rules: 'old' }), 409);
  assert.equal(await status({ board: '__proto__' }), 400);
  assert.equal(await status({ name: ' \u200b ' }), 400);
  assert.equal(await status({ log: [5000, 0] }), 400);
  assert.equal(await status({ log: Array(80000).fill(0) }), 400);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('null')).status, 400);
  assert.equal((await post('x'.repeat(600000))).status, 413);
});

test('limits how often one address can submit', async () => {
  let last; for (let i = 0; i < 11; i++) last = await post({}, '10.9.9.9');
  assert.equal(last.status, 429);
});

test('names are trimmed to something printable', () => {
  assert.equal(cleanName('  Åsa \n Öberg\u202e '), 'Åsa Öberg');
  assert.equal([...cleanName('🎱'.repeat(50))].length, 20);
  assert.equal(cleanName(7), '');
});

test('serves the page and nothing else', async () => {
  assert.equal(await (await fetch(url)).text(), '<p>game</p>');
  for (const p of ['/scores.json', '/server/server.js', '/../package.json', '/.git/config', '/data/scores.json']) assert.equal((await fetch(url + p)).status, 404, p);
});

test('a damaged score file is reported, not overwritten', async () => {
  writeFileSync(join(dir, 'scores.json'), '{oops');
  const log = console.error; console.error = () => {};
  assert.equal((await post(run)).status, 500);
  console.error = log;
  assert.equal(readFileSync(join(dir, 'scores.json'), 'utf8'), '{oops');
});

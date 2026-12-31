// Serves the game page and the leaderboards. No dependencies beyond Node.
// A finished run arrives as a recording of the steering. The server plays it again with the same
// physics and works out the time itself, so a made-up time is never accepted.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { replay, HOLD, DT } from '../src/physics.js';
import { rules } from './rules.js';

const BOARDS = { // leaderboard → physics mode, dust
  normal: ['normal', false], vr: ['normal', false], insane: ['insane', false],
  'normal-dust': ['normal', true], 'vr-dust': ['normal', true], 'insane-dust': ['insane', true],
};
const KEEP = 100, SHOW = 10;
const MAX_SECONDS = 600, MAX_SAMPLES = (2 * MAX_SECONDS) / (HOLD * DT);
const MAX_BODY = 512 * 1024;
const PER_MINUTE = 10; // submissions from one address

export function cleanName(name) {
  if (typeof name !== 'string') return '';
  return [...name.normalize('NFC').replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim()].slice(0, 20).join('').trim();
}

class Refused extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

export function createApp({ dataDir, page }) {
  const file = join(dataDir, 'scores.json');
  const empty = () => Object.fromEntries(Object.keys(BOARDS).map((b) => [b, []]));
  // Read on every request, so removing an entry by hand takes effect at once.
  function load() {
    try { return { ...empty(), ...JSON.parse(readFileSync(file, 'utf8')) }; } catch (e) {
      if (e.code === 'ENOENT') return empty();
      throw e; // a damaged file must not be silently replaced by an empty one
    }
  }
  function save(scores) {
    writeFileSync(`${file}.tmp`, JSON.stringify(scores, null, 1));
    renameSync(`${file}.tmp`, file);
  }
  const top = (scores) => Object.fromEntries(Object.keys(BOARDS).map((b) =>
    [b, scores[b].slice(0, SHOW).map(({ name, time }) => ({ name, time }))]));

  let recent = new Map(), windowStart = 0;
  function limit(address) {
    if (Date.now() - windowStart > 60000) { recent = new Map(); windowStart = Date.now(); }
    const n = (recent.get(address) ?? 0) + 1;
    recent.set(address, n);
    if (n > PER_MINUTE) throw new Refused(429, 'busy');
  }

  function submit({ board, name, rules: played, log } = {}) {
    if (!Object.hasOwn(BOARDS, board)) throw new Refused(400, 'board');
    name = cleanName(name);
    if (!name) throw new Refused(400, 'name');
    if (played !== rules) throw new Refused(409, 'version');
    if (!Array.isArray(log) || log.length % 2 || !log.every((n) => Number.isInteger(n) && Math.abs(n) <= 1000)) throw new Refused(400, 'log');
    if (log.length > MAX_SAMPLES) throw new Refused(400, 'long');
    const [mode, dust] = BOARDS[board];
    const run = replay(mode, log, dust);
    if (run.state !== 'won') throw new Refused(422, 'unfinished');

    const time = Math.floor(run.time * 1000) / 1000; // the game rounds down too
    const scores = load(), key = name.toLowerCase();
    const old = scores[board].find((s) => s.name.toLowerCase() === key);
    const improved = !old || time < old.time;
    if (improved) {
      // Best time per name; on equal times the earlier one stays ahead.
      scores[board] = [...scores[board].filter((s) => s !== old), { name, time, date: new Date().toISOString() }]
        .sort((a, b) => a.time - b.time).slice(0, KEEP);
      save(scores);
    }
    const rank = scores[board].findIndex((s) => s.name.toLowerCase() === key) + 1;
    return { time, best: improved ? time : old.time, rank: rank || null, scores: top(scores) };
  }

  async function body(req) {
    const parts = []; let size = 0;
    for await (const part of req) {
      if ((size += part.length) > MAX_BODY) throw new Refused(413, 'long');
      parts.push(part);
    }
    try { return JSON.parse(Buffer.concat(parts).toString()) ?? {}; } catch { throw new Refused(400, 'json'); }
  }

  // The page is one file; `npm run build` replaces it and the new one is picked up here.
  let cached = {};
  function html() {
    const { mtimeMs } = statSync(page);
    if (cached.mtimeMs !== mtimeMs) {
      const raw = readFileSync(page);
      cached = { mtimeMs, raw, zip: gzipSync(raw), etag: `W/"${createHash('sha256').update(raw).digest('hex').slice(0, 16)}"` };
    }
    return cached;
  }

  return createServer(async (req, res) => {
    const json = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(data));
    };
    try {
      const path = req.url.split('?')[0], reading = req.method === 'GET' || req.method === 'HEAD';
      if (path === '/api/scores' && reading) return json(200, top(load()));
      if (path === '/api/scores' && req.method === 'POST') {
        limit(req.headers['x-real-ip'] ?? req.socket.remoteAddress); // set by the reverse proxy
        return json(200, submit(await body(req)));
      }
      if ((path === '/' || path === '/index.html') && reading) {
        const { raw, zip, etag } = html();
        const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', vary: 'accept-encoding', etag };
        if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
        const useZip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
        const data = useZip ? zip : raw;
        res.writeHead(200, { ...headers, ...(useZip && { 'content-encoding': 'gzip' }), 'content-length': data.length });
        return res.end(req.method === 'HEAD' ? undefined : data);
      }
      json(404, { error: 'not found' });
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      if (e.status === 413) res.setHeader('connection', 'close');
      json(e.status ?? 500, { error: e instanceof Refused ? e.message : 'server' });
    }
  });
}

if (import.meta.main) {
  const root = join(import.meta.dirname, '..');
  const app = createApp({ dataDir: process.env.DATA_DIR ?? join(root, 'data'), page: join(root, 'public/index.html') });
  app.listen(process.env.PORT ?? 3170, process.env.HOST ?? '127.0.0.1', () => console.log('listening', app.address()));
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { app.close(() => process.exit(0)); app.closeAllConnections(); });
}

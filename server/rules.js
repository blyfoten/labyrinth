// Fingerprint of the physics and the level. A run can only be replayed by the rules it was played with,
// so the page and the server compare this before a time is accepted.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const hash = createHash('sha256');
for (const f of ['physics.js', 'level.js']) hash.update(readFileSync(new URL(`../src/${f}`, import.meta.url)));
export const rules = hash.digest('hex').slice(0, 12);

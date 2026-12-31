// Bundles src/ and three.js into one standalone file: labyrinth.html (and public/index.html, the live site)
// `node build.mjs --debug <file>` writes a copy that exposes the game state for testing.
import { build } from 'esbuild';
import { rules } from './server/rules.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const debug = process.argv[2] === '--debug';
const r = await build({
  entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'esm', write: false, 
  define: { DEBUG: String(debug), RULES: JSON.stringify(rules) },
});
const js = r.outputFiles[0].text.replaceAll('</script', '<\\/script');
const html = readFileSync('src/index.html', 'utf8').replace('/*BUNDLE*/', () => js);
if (debug) writeFileSync(process.argv[3], html);
else {
  mkdirSync('public', { recursive: true });
  writeFileSync('labyrinth.html', html);
  writeFileSync('public/index.html', html); // served at labyrinth.cfor.se
}

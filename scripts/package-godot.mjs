// Build the Asset Store download from product files alone. Keep the optional
// templates inert until the user adds them to a project in the editor.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const output = process.argv[2];
if (!output || !output.endsWith('.zip')) throw Error('Usage: npm run pack:godot -- <new-file.zip>');
const base = fileURLToPath(new URL('../integrations/godot/', import.meta.url));
const root = 'addons/topotopo/';
const files = {};
function add(dest, source) {
  const data = readFileSync(join(base, source));
  if (!data.length) throw Error('Empty file ' + source);
  files[root + dest] = data;
}
for (const name of readdirSync(join(base, root)).sort()) {
  if (/^[a-z_]+\.gd$/.test(name)) add(name, root + name);
}
for (const name of ['LICENSE', 'README.md', 'plugin.cfg', 'dock.tscn', 'icons/topotopo.svg', 'tools/check.gd']) {
  add(name, root + name);
}
for (const id of ['house', 'promenade']) {
  for (const file of [id + '.topo', 'graphs/' + id + '.json', 'README.md']) {
    add('examples/' + id + '/' + file + '.topotemplate', 'generators/' + id + '/' + file);
  }
}
for (const name of ['arcade', 'atelier', 'lantern', 'oriel']) {
  add('examples/pieces/' + name + '.glb.topotemplate', 'generators/pieces/' + name + '.glb');
}
for (const key of ['plugin.gd', 'generator.gd', 'examples/house/house.topo.topotemplate', 'examples/promenade/promenade.topo.topotemplate']) {
  if (!files[root + key]) throw Error('Missing ' + key);
}
const data = zipSync(files, { level: 9, mtime: new Date(2020, 0, 1) });
writeFileSync(output, data, { flag: 'wx' });
console.log(Object.keys(files).length, 'files,', data.length, 'bytes:', output);

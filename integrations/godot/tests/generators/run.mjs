// From the repository root with dependencies installed and GODOT pointing to Godot 4.7
// (on Windows use *_console.exe), run node integrations/godot/tests/generators/run.mjs.
// Use --keep to inspect the disposable project after a successful run. Failures always retain it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const godot = process.env.GODOT;
assert(godot && fs.existsSync(godot), 'Set GODOT to the Godot editor executable');
const integration = path.resolve(import.meta.dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-generators-'));
const project = path.join(tmp, 'project');
console.log('Generator test project', project);
const env = {
  ...process.env,
  TOPOTOPO_CLI: path.resolve(integration, '../../src/cli.ts'), TOPOTOPO_NODE: process.execPath,
  TOPOTOPO_CACHE: path.join(tmp, 'cache'), TOPOTOPO_NODE_CACHE_DIR: path.join(tmp, 'node-cache'),
  TOPOTOPO_CONFIG: path.join(tmp, 'config.json'),
};
delete env.TOPOTOPO_LIBRARIES;
delete env.TOPOTOPO_GODOT_WINDOW;
delete env.TOPOTOPO_GENERATOR_TEST;
for (const key of ['APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'HOME']) {
  env[key] = path.join(tmp, key);
  fs.mkdirSync(env[key]);
}

function run(stage) {
  const editor = stage !== 'import';
  const r = spawnSync(godot, ['--headless', '--path', project, editor ? '--editor' : '--import'], {
    env: editor ? { ...env, TOPOTOPO_GODOT_WINDOW: '1', TOPOTOPO_GENERATOR_TEST: stage } : env,
    encoding: 'utf8', windowsHide: true, timeout: 150_000, maxBuffer: 16 * 1024 * 1024,
  });
  const log = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '');
  fs.writeFileSync(path.join(tmp, stage + '.log'), log);
  console.log(stage, log.split(/\r?\n/).filter(l => /^(PASS|FAIL)|\bERROR\b/.test(l)).join('\n'));
  if (r.error) throw r.error;
  assert.equal(r.status, 0, stage);
  assert.doesNotMatch(log, /\bERROR\b/);
  if (editor) assert.match(log, /^GENERATOR RESULT 0$/m);
}

const config = path.join(project, 'project.godot');
fs.cpSync(path.join(integration, 'addons/topotopo'), path.join(project, 'addons/topotopo'), { recursive: true });
for (const folder of ['house', 'promenade', 'pieces']) {
  fs.cpSync(path.join(integration, 'generators', folder), path.join(project, folder), { recursive: true });
}
fs.copyFileSync(path.join(integration, 'tests/project/project.godot'), config);
fs.writeFileSync(path.join(project, 'Street.tscn'), '[gd_scene format=3]\n\n[node name="Street" type="Node3D"]\n');
run('import');

const plugin = path.join(project, 'tests/generators');
fs.mkdirSync(plugin, { recursive: true });
fs.copyFileSync(path.join(import.meta.dirname, 'live.gd'), path.join(plugin, 'live.gd'));
fs.writeFileSync(path.join(plugin, 'plugin.cfg'), '[plugin]\nname="Generator test"\nscript="live.gd"\n');
fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('"res://addons/topotopo/plugin.cfg"', '"res://addons/topotopo/plugin.cfg", "res://tests/generators/plugin.cfg"'));
run('place');
run('reopen');
if (!process.argv.includes('--keep')) fs.rmSync(tmp, { recursive: true, force: true });

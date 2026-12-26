// From the repository root with dependencies installed and GODOT pointing to Godot 4.7
// (on Windows use *_console.exe), run node integrations/godot/tests/generators/run.mjs.
// Use --keep to inspect the disposable project after a successful run. Failures always retain it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';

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

function run(stage, args = [], status = 0, expectedIssue = null) {
  const editor = stage === 'place' || stage === 'reopen';
  const r = spawnSync(godot, ['--headless', '--path', project, ...(args.length ? args : [editor ? '--editor' : '--import'])], {
    env: editor ? { ...env, TOPOTOPO_GODOT_WINDOW: '1', TOPOTOPO_GENERATOR_TEST: stage } : env,
    encoding: 'utf8', windowsHide: true, timeout: 150_000, maxBuffer: 16 * 1024 * 1024,
  });
  const log = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '');
  fs.writeFileSync(path.join(tmp, stage + '.log'), log);
  const filtered = expectedIssue ? log.replace(expectedIssue, 'PASS expected stale placement') : log;
  console.log(stage, filtered.split(/\r?\n/).filter(l => /^(PASS|FAIL)|\bERROR\b/.test(l)).join('\n'));
  if (r.error) throw r.error;
  assert.equal(r.status, status, stage);
  if (expectedIssue) assert.match(log, expectedIssue);
  assert.doesNotMatch(filtered, /\bERROR\b/);
  if (editor) {
    assert.match(log, /^GENERATOR RESULT 0$/m);
    assert.doesNotMatch(log, /was cooked but Godot's file system does not show it/);
  }
}

const config = path.join(project, 'project.godot');
const zip = path.join(tmp, 'addon.zip');
const packaged = spawnSync(process.execPath, [path.join(integration, '../../scripts/package-godot.mjs'), zip], { encoding: 'utf8' });
assert.equal(packaged.status, 0, packaged.stderr);
for (const [file, bytes] of Object.entries(unzipSync(fs.readFileSync(zip)))) {
  assert.match(file, /^addons\/topotopo\/[a-zA-Z0-9_./]+$/);
  assert(!file.includes('..'));
  const dest = path.join(project, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, bytes, { flag: 'wx' });
}
fs.copyFileSync(path.join(integration, 'tests/project/project.godot'), config);
fs.writeFileSync(path.join(project, 'Street.tscn'), '[gd_scene format=3]\n\n[node name="Street" type="Node3D"]\n');
run('import');

const plugin = path.join(project, 'tests/generators');
fs.mkdirSync(plugin, { recursive: true });
fs.copyFileSync(path.join(integration, 'tests/project/tests/check_generator_fields.gd'), path.join(plugin, 'fields.gd'));
run('fields', ['--script', 'res://tests/generators/fields.gd']);
fs.copyFileSync(path.join(import.meta.dirname, 'live.gd'), path.join(plugin, 'live.gd'));
fs.writeFileSync(path.join(plugin, 'plugin.cfg'), '[plugin]\nname="Generator test"\nscript="live.gd"\n');
fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('"res://addons/topotopo/plugin.cfg"', '"res://addons/topotopo/plugin.cfg", "res://tests/generators/plugin.cfg"'));
run('place');
run('reopen');

// An unchanged .tscn can come from the export cache. A new GLB at the same path
// still invalidates just the placement using it, with no scene reopened or saved.
const preset = fs.readFileSync(path.join(integration, 'tests/project/export_presets.cfg'), 'utf8');
fs.writeFileSync(path.join(project, 'export_presets.cfg'), preset.replace('exclude_filter=""', 'exclude_filter="addons/topotopo/*, tests/*"'));
const pack = ['--export-pack', 'Pack', path.join(tmp, 'street.zip')];
const check = ['--script', 'res://addons/topotopo/tools/check.gd'];
run('check-current', check);
run('export-current', pack);
const wall = path.join(project, 'topotopo-examples', 'pieces', 'arcade.glb');
const original = fs.readFileSync(wall);
try {
  fs.copyFileSync(path.join(project, 'topotopo-examples', 'pieces', 'atelier.glb'), wall);
  run('check-stale', check, 1, /TopoTopo check: placement\s+res:\/\/Street\.tscn \(Canal\/Custom\): Stale placement/);
  // Godot reports plugin errors in the log while still returning 0 from --export-pack.
  run('export-stale', pack, 0, /ERROR: TopoTopo: res:\/\/Street\.tscn \(Canal\/Custom\): Stale placement/);
} finally {
  fs.writeFileSync(wall, original);
}
if (!process.argv.includes('--keep')) fs.rmSync(tmp, { recursive: true, force: true });

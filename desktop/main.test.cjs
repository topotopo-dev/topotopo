'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readWindowState, writeWindowState, restoreBounds } = require('./main.cjs');

test('window state stores each window kind and tolerates missing or damaged entries', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topotopo-window-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'window-state.json');
  const home = { x: 200, y: 120, width: 900, height: 650, maximized: true };
  const workspace = { ...home, x: -1100, maximized: false };
  const editor = { ...home, width: 640 };
  assert.deepEqual(readWindowState(file), {});
  writeWindowState(file, { home, workspace, package: editor });
  assert.deepEqual(readWindowState(file), { home, workspace, package: editor });
  writeWindowState(file, { home: { ...home, width: 0 }, workspace });
  assert.deepEqual(readWindowState(file), { workspace });
  assert.equal(fs.existsSync(file + '.tmp'), false);
  fs.writeFileSync(file, '{');
  assert.deepEqual(readWindowState(file), {});
});

test('window bounds preserve an available display and move unreachable windows to the primary work area', () => {
  const primary = { x: 0, y: 0, width: 1280, height: 720 };
  const secondary = { x: -1920, y: -100, width: 1920, height: 1050 };
  const saved = { x: -1500, y: 40, width: 1000, height: 650 };
  assert.deepEqual(restoreBounds(saved, [primary, secondary], primary), saved);
  assert.deepEqual(restoreBounds(saved, [primary], primary), { x: 140, y: 35, width: 1000, height: 650 });
  assert.deepEqual(restoreBounds({ ...saved, x: 1260, y: 100 }, [primary], primary), { x: 140, y: 35, width: 1000, height: 650 });
  assert.deepEqual(restoreBounds({ ...saved, x: -3000, width: 2500, height: 1200 }, [primary], primary), primary);
  assert.deepEqual(restoreBounds(undefined, [primary], primary), primary);
});

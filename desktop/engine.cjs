'use strict';

const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const readline = require('node:readline');
const fs = require('node:fs/promises');
const disk = require('node:fs');

function localUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port && !url.username && !url.password ? url : null;
  } catch { return null; }
}
function editRoute(url, base) {
  const u = new URL(url, base);
  return u.protocol === 'http:' && u.origin === base.origin && /^\/p\/[^/]+\/[^/]+\/edit\/?$/.test(u.pathname) ? u.pathname.replace(/\/$/, '') : null;
}
function fileArgument(argv, cwd) {
  const file = argv.find(arg => /\.(topo|topows)$/i.test(arg));
  return file ? { kind: /\.topows$/i.test(file) ? 'workspace' : 'package', file: path.resolve(cwd, file) } : null;
}
async function canonicalDir(file, importPackage) {
  const resolved = await fs.realpath(file);
  if (!(await fs.stat(resolved)).isFile()) throw new Error(`Not a file: ${file}`);
  // A portable .topo in Downloads names the archive itself. Sending that folder to /api/open could select
  // a different manifest. Ask our own bundled engine to prepare the same editable copy as the CLI first.
  if (/\.topo$/i.test(file)) {
    const fd = await fs.open(resolved, 'r');
    const header = Buffer.alloc(4);
    try { await fd.read(header, 0, 4, 0); } finally { await fd.close(); }
    if (header.readUInt32LE(0) === 0x04034b50) {
      if (!importPackage) throw new Error('Expected an unpacked manifest');
      const manifest = await importPackage(resolved);
      if (!path.isAbsolute(manifest) || !manifest.endsWith('.topo')) throw new Error('Invalid portable import response');
      return canonicalDir(manifest);
    }
  }
  return fs.realpath(path.dirname(resolved));
}
async function droppedFile(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return null;
  const target = fileArgument([file], '');
  if (!target) return null;
  const stat = await fs.stat(file).catch(() => null);
  return stat?.isFile() ? target : null;
}
function workspaceKey(url) {
  const name = /^(?:\/model)?\/w\/([^/]+)(?:\/|$)/.exec(url.pathname)?.[1];
  if (!name) return null;
  try { return `workspace:${decodeURIComponent(name)}`; } catch { return null; }
}
function folderKey(dir) {
  return process.platform === 'win32' ? path.normalize(dir).toLowerCase() : path.normalize(dir);
}
function request(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(5000), redirect: 'manual' });
}
class EngineResponseError extends Error {
  constructor(status, message) {
    super(message || `Engine returned ${status}`);
    this.status = status;
  }
}
async function json(response) {
  const data = await response.json();
  if (!response.ok) throw new EngineResponseError(response.status, data.error);
  return data;
}
const LOG_LIMIT = 256 * 1024;
class EngineLog {
  constructor(userData) {
    this.file = path.join(userData, 'engine.log');
  }
  start() {
    try {
      disk.mkdirSync(path.dirname(this.file), { recursive: true });
      for (const [from, to] of [[`${this.file}.1`, `${this.file}.2`], [this.file, `${this.file}.1`]]) {
        try { disk.renameSync(from, to); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      const header = Buffer.from(`TopoTopo engine started at ${new Date().toISOString()}\n`);
      disk.writeFileSync(this.file, header);
      this.size = header.length;
    } catch (error) { console.error(error); }
  }
  write(value) {
    if (this.size === undefined) return;
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
    try {
      if (this.size + chunk.length > LOG_LIMIT) {
        const tail = disk.readFileSync(this.file).subarray(-LOG_LIMIT / 2);
        const kept = chunk.subarray(-LOG_LIMIT / 2);
        disk.writeFileSync(this.file, Buffer.concat([tail, kept]));
        this.size = tail.length + kept.length;
      } else {
        disk.appendFileSync(this.file, chunk);
        this.size += chunk.length;
      }
    } catch (error) {
      this.size = undefined;
      console.error(error);
    }
  }
  error(error) {
    this.write(`\n${error?.stack || error}\n`);
  }
}
class Engine {
  constructor(resources, log) {
    this.dir = path.join(resources, 'engine');
    this.log = log;
    this.child = null;
    this.base = null;
  }
  async start() {
    this.log?.start();
    const child = this.child = spawn(path.join(this.dir, 'node.exe'), [path.join(this.dir, 'dist', 'cli.js'), 'web', '--json', '--port', '0'], {
      cwd: this.dir, env: { ...process.env, TOPOTOPO_EDITOR_IDLE_MS: '10000' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    child.stdin.on('error', () => {});
    child.once('exit', code => { if (this.base) this.onExit?.(code); });
    this.closed = new Promise(resolve => {
      child.once('close', (code, signal) => {
        this.log?.write(`\nEngine exited (${signal ?? code}).\n`);
        resolve();
      });
    });
    child.stdout.on('data', chunk => this.log?.write(chunk));
    child.stderr.on('data', chunk => this.log?.write(chunk));
    const lines = readline.createInterface({ input: child.stdout });
    const line = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Engine did not start in time')), 60000);
      const finish = (error, value) => { clearTimeout(timer); child.off('error', onError); child.off('exit', onExit); lines.off('line', onLine); lines.close(); child.stdout.resume(); error ? reject(error) : resolve(value); };
      const onError = error => finish(error);
      const onExit = () => finish(new Error('Engine exited before starting'));
      const onLine = value => finish(null, value);
      child.once('error', onError); child.once('exit', onExit); lines.once('line', onLine);
    });
    let value;
    try { value = JSON.parse(line).url; } catch { throw new Error('Invalid engine startup response'); }
    const base = localUrl(value);
    if (!base || base.pathname !== '/' || base.search || base.hash) throw new Error('Invalid engine startup URL');
    this.base = base;
    return base;
  }
  async editableDir(file) {
    return canonicalDir(file, archive => this.unpackPortable(archive));
  }
  async unpackPortable(archive) {
    return new Promise((resolve, reject) => {
      const args = [path.join(this.dir, 'dist', 'cli.js'), 'unpack', archive, '--reuse'];
      execFile(path.join(this.dir, 'node.exe'), args, { cwd: this.dir, windowsHide: true, timeout: 75000 }, (error, stdout) => {
        const manifest = stdout?.trimEnd();
        if (error) reject(error);
        else if (!manifest || !path.isAbsolute(manifest) || !manifest.endsWith('.topo')) reject(new Error('Invalid portable import response'));
        else resolve(manifest);
      });
    });
  }
  async open(target) {
    const result = await json(await request(new URL('/api/open', this.base), { method: 'POST', headers: { 'content-type': 'application/json', 'x-topotopo-open': '1' }, body: JSON.stringify({ ...target, ...(target.kind === 'package' ? { edit: true } : {}) }) }));
    const url = new URL(result.url, this.base);
    if (url.protocol !== 'http:' || url.origin !== this.base.origin) throw new Error('Invalid open response');
    return { url, dir: result.dir };
  }
  async currentEditor(route) {
    const response = await request(new URL(`${route}?wait=1`, this.base), { redirect: 'manual' });
    if (!response.ok) { await response.body?.cancel(); return null; }
    const status = await response.json();
    return status.url ? { url: localUrl(status.url), dir: status.dir } : null;
  }
  async editor(route) {
    // Do not follow redirects: only the engine's JSON response grants an editor origin.
    const start = await request(new URL(route, this.base), { redirect: 'manual' });
    await start.body?.cancel();
    if (!start.ok && start.status !== 302) throw new Error(`Could not start editor (${start.status})`);
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      const status = await json(await request(new URL(`${route}?wait=1`, this.base), { redirect: 'manual' }));
      if (status.url) {
        const url = localUrl(status.url);
        if (!url) throw new Error('Invalid editor URL');
        if (typeof status.dir !== 'string' || !path.isAbsolute(status.dir)) throw new Error('Invalid editor folder');
        return { url, dir: await fs.realpath(status.dir) };
      }
      if (!status.starting) throw new Error('Editor did not start');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Editor did not start in time');
  }
  async stop() {
    this.stopping ??= this.stopChild();
    return this.stopping;
  }
  async stopChild() {
    const child = this.child;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return this.closed;
    child.stdin.end();
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        // /T targets only the tree rooted at the child created above.
        if (process.platform === 'win32' && child.pid) execFile(path.resolve(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 3000 }, () => resolve());
        else { child.kill('SIGKILL'); resolve(); }
      }, 30000);
      void this.closed.then(() => { clearTimeout(timer); resolve(); });
    });
  }
}
module.exports = { Engine, EngineLog, EngineResponseError, editRoute, fileArgument, droppedFile, localUrl, canonicalDir, folderKey, workspaceKey };

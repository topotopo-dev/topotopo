'use strict';

const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const readline = require('node:readline');
const fs = require('node:fs/promises');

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
async function canonicalDir(file) {
  const resolved = await fs.realpath(file);
  if (!(await fs.stat(resolved)).isFile()) throw new Error(`Not a file: ${file}`);
  return fs.realpath(path.dirname(resolved));
}
function folderKey(dir) {
  return process.platform === 'win32' ? path.normalize(dir).toLowerCase() : path.normalize(dir);
}
function request(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(5000), redirect: 'manual' });
}
async function json(response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Engine returned ${response.status}`);
  return data;
}
class Engine {
  constructor(resources) {
    this.dir = path.join(resources, 'engine');
    this.child = null;
    this.base = null;
  }
  async start() {
    const child = this.child = spawn(path.join(this.dir, 'node.exe'), [path.join(this.dir, 'dist', 'cli.js'), 'web', '--json', '--port', '0'], {
      cwd: this.dir, env: { ...process.env, TOPOTOPO_EDITOR_IDLE_MS: '10000' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    child.stdin.on('error', () => {});
    child.once('exit', code => { if (this.base) this.onExit?.(code); });
    child.stderr.on('data', chunk => process.stderr.write(chunk));
    const lines = readline.createInterface({ input: child.stdout });
    const line = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Engine did not start in time')), 60000);
      const finish = (error, value) => { clearTimeout(timer); child.off('error', onError); child.off('exit', onExit); lines.off('line', onLine); error ? reject(error) : resolve(value); };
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
    const child = this.child;
    if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
    child.stdin.end();
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        // /T targets only the tree rooted at the child created above.
        if (process.platform === 'win32' && child.pid) execFile(path.resolve(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 3000 }, () => resolve());
        else { child.kill('SIGKILL'); resolve(); }
      }, 30000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
}
module.exports = { Engine, editRoute, fileArgument, localUrl, canonicalDir, folderKey };

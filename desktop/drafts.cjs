'use strict';

// Keep the editor and its agents on a normal package. Only this process knows
// the save destination. No filename supplied by a page is ever a write target.
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { folderKey } = require('./engine.cjs');

const hash = data => createHash('sha256').update(data).digest('hex');
const maybe = async file => fs.lstat(file).catch(err => {
  if (err.code !== 'ENOENT') throw err;
  return null;
});
const inside = (root, file) => folderKey(file).startsWith(folderKey(root) + path.sep);
const conflict = () => new Error('The saved project changed on disk. Use Save As to keep both versions.');

async function digest(file) {
  const stat = await maybe(file);
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('Expected a regular project file.');
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

async function atomicJSON(file, data) {
  const part = file + '.' + randomUUID();
  await fs.writeFile(part, JSON.stringify(data), { flag: 'wx', mode: 0o600, flush: true });
  try { await fs.rename(part, file); }
  finally { await fs.rm(part, { force: true }); }
}

// Include edits from an agent and inputs dropped into the project. Exclude
// generated caches, thumbnails and export files from the unsaved indicator.
async function snapshot(dir, cache = new Map()) {
  const files = Object.create(null);
  async function walk(rel) {
    for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
      const key = rel + entry.name;
      if (!rel && !['graphs', 'inputs', 'assets', 'linked', 'packages'].includes(key) && !/\.(json|topo)$/i.test(key)) continue;
      if (entry.name.startsWith('.') && key !== 'inputs/.markers.json') continue;
      const file = path.join(dir, key);
      if (entry.isDirectory()) { await walk(key + '/'); continue; }
      if (!entry.isFile()) throw new Error('Cannot save a link in the project.');
      const st = await fs.stat(file, { bigint: true });
      const stamp = [st.ino, st.size, st.mtimeNs, st.ctimeNs].join('/');
      const last = cache.get(key);
      files[key] = last?.stamp === stamp ? last.hash : await digest(file);
      cache.set(key, { stamp, hash: files[key] });
    }
  }
  await walk('');
  return files;
}

function changes(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k]);
}

// The original folder can be in a repository or a game project. Apply only
// modified authoring files. Never mirror or replace that folder as a whole.
async function saveFolder(draft, current) {
  const base = path.dirname(draft.file);
  if (folderKey(await fs.realpath(base)) !== folderKey(base) || await digest(draft.file) !== draft.original) throw conflict();
  const writes = [];
  try {
    for (const key of changes(draft.baseline, current)) {
      if (!/^(?:(?:graphs|assets)\/[^/]+\.json|[^/]+\.json|inputs\/.+)$/.test(key) ||
          (!current[key] && !/^inputs\/\.?markers\.json$/.test(key))) {
        throw new Error('This change needs an independent project. Choose Save As.');
      }
      const file = path.join(base, key);
      if (!inside(base, file)) throw conflict();
      let parent = base;
      for (const part of key.split('/').slice(0, -1)) {
        parent = path.join(parent, part);
        const stat = await maybe(parent);
        if (stat && !stat.isDirectory()) throw conflict();
        if (!stat) await fs.mkdir(parent);
      }
      const was = await digest(file);
      if (was !== (draft.baseline[key] ?? null)) throw conflict();
      const temp = path.join(parent, '.' + randomUUID() + '.tmp');
      const write = { file, temp, backup: temp + '.bak', was, put: !!current[key] };
      writes.push(write);
      if (write.put) {
        await fs.copyFile(path.join(draft.dir, key), temp, fs.constants.COPYFILE_EXCL);
        if (await digest(temp) !== current[key]) throw conflict();
      }
    }
    for (const w of writes) {
      if (await digest(w.file) !== w.was) throw conflict();
      if (w.was) { await fs.copyFile(w.file, w.backup, fs.constants.COPYFILE_EXCL); w.backed = true; }
      if (w.put) await fs.rename(w.temp, w.file);
      else await fs.unlink(w.file);
      w.done = true;
    }
  } catch (error) {
    for (const w of writes.reverse()) {
      if (!w.done) continue;
      if (w.backed) await fs.rename(w.backup, w.file);
      else await fs.unlink(w.file);
    }
    throw error;
  } finally {
    for (const w of writes) await fs.rm(w.temp, { force: true }).catch(() => {});
  }
  for (const w of writes) if (w.backed) await fs.rm(w.backup, { force: true }).catch(() => {});
}

class Drafts {
  constructor(home, engine) {
    this.root = path.join(home, 'drafts');
    this.saved = path.join(home, 'saved-projects');
    this.engine = engine;
  }

  receipt(file) { return path.join(this.saved, hash(folderKey(file)) + '.json'); }

  async create(source, folder = false, untitled = false) {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    const root = path.join(this.root, randomUUID());
    await fs.mkdir(root, { mode: 0o700 });
    const dir = path.join(root, 'project');
    try {
      const original = folder ? null : await digest(source);
      await this.engine.projectCommand(folder ? 'studio-draft' : 'unpack', source, dir);
      const names = (await fs.readdir(dir)).filter(name => /\.topo$/i.test(name));
      if (names.length !== 1) throw new Error('Expected one project in the draft.');
      const manifest = names[0];
      const title = JSON.parse((await fs.readFile(path.join(dir, manifest), 'utf8')).replace(/^\uFEFF/, '')).title;
      // Only a file actually saved by this installation is an overwrite
      // destination. An identical copy in Downloads is a new document.
      let file = null;
      if (folder && !untitled) file = path.join(source, manifest);
      else if (!untitled && !folder) {
        const saved = await fs.readFile(this.receipt(source), 'utf8').then(JSON.parse).catch(() => null);
        if (saved?.sha256 === original && original === await digest(source)) file = source;
      }
      const cache = new Map(), baseline = await snapshot(dir, cache);
      const draft = { root, dir, title: title || path.parse(manifest).name, manifest, file, folder: !!file && folder,
        original: file && folder ? await digest(file) : original, baseline, cache };
      await this.checkpoint(draft);
      return draft;
    } catch (error) {
      // This newly allocated folder has never been opened by an editor.
      await fs.rm(root, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  async checkpoint({ root, baseline, title, manifest }) {
    // Recovery opens as Unsaved. In particular metadata recovered after a
    // crash is never trusted to designate a file that can be overwritten.
    await atomicJSON(path.join(root, 'draft.json'), { format: 'studio-draft-1', title, manifest, baseline });
  }

  async dirty(draft) {
    return changes(draft.baseline, await snapshot(draft.dir, draft.cache)).length > 0;
  }

  async save(draft, destination) {
    const current = await snapshot(draft.dir, draft.cache);
    if (!destination && draft.folder) {
      await saveFolder(draft, current);
    } else {
      const file = destination || draft.file;
      if (!file || !path.isAbsolute(file) || !/\.topo$/i.test(file) ||
          inside(this.root, file) || inside(await fs.realpath(this.root), path.join(await fs.realpath(path.dirname(file)), path.basename(file)))) {
        throw new Error('Choose a .topo file outside the drafts folder.');
      }
      const before = await digest(file);
      if (!destination && before !== draft.original) throw conflict();
      if (before) {
        const fd = await fs.open(file, 'r');
        const header = Buffer.alloc(4);
        try { await fd.read(header, 0, 4, 0); } finally { await fd.close(); }
        if (header.readUInt32LE(0) !== 0x04034b50) throw new Error('Choose another name. This file belongs to a project folder.');
      }
      const temp = path.join(path.dirname(file), '.' + randomUUID() + '.topo');
      try {
        await this.engine.projectCommand('studio-pack', draft.dir, temp);
        if (await digest(file) !== before || changes(current, await snapshot(draft.dir, draft.cache)).length) throw conflict();
        const sha256 = await digest(temp);
        await fs.mkdir(this.saved, { recursive: true, mode: 0o700 });
        await fs.rename(temp, file);
        draft.file = file;
        draft.original = sha256;
        draft.folder = false;
        await atomicJSON(this.receipt(file), { sha256 });
      } finally { await fs.rm(temp, { force: true }); }
    }
    draft.baseline = current;
    await this.checkpoint(draft);
  }

  async recover(log) {
    const found = [];
    if (!await maybe(this.root)) return found;
    for (const entry of await fs.readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(entry.name)) continue;
      const root = path.join(this.root, entry.name), dir = path.join(root, 'project');
      const record = path.join(root, 'draft.json');
      try {
        if (!(await maybe(record))?.isFile() || !(await maybe(dir))?.isDirectory()) continue;
        const { format, baseline, title, manifest } = JSON.parse(await fs.readFile(record, 'utf8'));
        if (format !== 'studio-draft-1' || typeof title !== 'string' || typeof manifest !== 'string' ||
            path.basename(manifest) !== manifest || !/\.topo$/i.test(manifest) || !baseline?.[manifest]) continue;
        const draft = { root, dir, baseline, title, manifest, file: null, folder: false, cache: new Map() };
        if (await this.dirty(draft)) found.push(draft);
        else await this.finish(draft);
      } catch (err) { log.error(err); }
    }
    return found;
  }

  async finish(draft) {
    if (path.dirname(draft.root) !== this.root || draft.dir !== path.join(draft.root, 'project')) throw new Error('Invalid draft');
    // Never discard an export, or an extra file created in the working folder.
    const extras = (await fs.readdir(draft.dir)).filter(name => !['inputs', 'graphs', 'assets', 'packages', 'linked', '.web', draft.manifest].includes(name) &&
      !Object.hasOwn(draft.baseline, name));
    if (extras.length) await fs.rename(path.join(draft.root, 'draft.json'), path.join(draft.root, 'closed.json'));
    else await fs.rm(draft.root, { recursive: true, force: true, maxRetries: 3 });
  }
}

module.exports = { Drafts };

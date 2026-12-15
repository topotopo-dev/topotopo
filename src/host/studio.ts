// Studio uses normal, writable package folders. A draft must also work for local projects
// that cannot be published as a portable archive (for example very large inputs).
import fs from 'node:fs';
import path from 'node:path';
import { copiesFor, filesAt, manifestFile, readManifest, readUses } from '../package.ts';
import { readLockAt, usesClosure } from '../packages/registry.ts';
import { graphFiles } from '../session.ts';
import { isPublishedCopy } from './godot.ts';

function copy(from: string, to: string) {
  fs.cpSync(from, to, {
    recursive: true, mode: fs.constants.COPYFILE_FICLONE, force: false, errorOnExist: true,
    filter(file) {
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Cannot draft a linked file: ' + file);
      return true;
    },
  });
}

/** Snapshot editable files, never the surrounding repository, caches, exports or version history. */
export function studioDraft(folder: string, destination: string, parents: string[] = []) {
  const dir = fs.realpathSync.native(folder), target = path.resolve(destination);
  const manifest = manifestFile(dir);
  if (isPublishedCopy(manifest)) throw new Error('Open the working folder of this project.');
  if (parents.includes(dir) || parents.length > 8) throw new Error('Circular or deeply nested project links.');
  if (['inputs', 'assets', 'packages'].some(sub => target.startsWith(path.join(dir, sub) + path.sep)))
    throw new Error('The draft folder must be outside the project data.');
  const m = readManifest(dir);
  fs.mkdirSync(target, { mode: 0o700 });
  for (const file of graphFiles(dir).values()) {
    copy(file, path.join(target, path.relative(dir, file)));
  }
  for (const sub of ['assets', 'inputs']) {
    const source = path.join(dir, sub);
    if (fs.existsSync(source)) copy(source, path.join(target, sub));
  }
  const store = copiesFor(dir);
  if (store.workspace) m.uses = readUses(store);
  if (Object.keys(m.uses).length) {
    const lock = readLockAt(store.packages);
    for (const [pkg, v] of usesClosure(m.uses, lock)) {
      copy(path.join(store.packages, pkg, v), path.join(target, 'packages', pkg, v));
    }
    copy(path.join(store.packages, 'lock.json'), path.join(target, 'packages', 'lock.json'));
  }
  for (const [alias, source] of Object.entries(filesAt(dir, m))) {
    fs.mkdirSync(path.join(target, 'linked'), { recursive: true });
    studioDraft(source, path.join(target, 'linked', alias), [...parents, dir]);
    m.files![alias] = 'linked/' + alias;
  }
  const file = path.join(target, path.basename(manifest));
  fs.writeFileSync(file, JSON.stringify(m, null, 2), { flag: 'wx' });
  return file;
}

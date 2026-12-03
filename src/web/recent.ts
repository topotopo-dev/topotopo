import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { folderKey } from '../scan.ts';
import { manifestAt, workspaceAt, writeAtomic } from '../package.ts';

export interface RecentOpen {
  kind: 'package' | 'workspace';
  dir: string;
  edit: boolean;
}

const LIMIT = 8;

export const recentKey = (entry: RecentOpen) =>
  createHash('sha256').update(entry.kind + '\0' + folderKey(entry.dir)).digest('hex').slice(0, 24);

export function recentStore(home: string, packageManifestDir: (dir: string) => string) {
  const file = path.join(home, 'recent.json');
  const exists = (entry: RecentOpen): boolean => {
    try { return !!(entry.kind === 'package' ? manifestAt(packageManifestDir(entry.dir)) : workspaceAt(entry.dir)); }
    catch { return false; }
  };
  const save = (items: RecentOpen[]) => {
    fs.mkdirSync(home, { recursive: true });
    writeAtomic(file, JSON.stringify(items, null, 2) + '\n');
  };
  const read = (): RecentOpen[] => {
    let rows: unknown;
    try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
    if (!Array.isArray(rows)) return [];
    const items: RecentOpen[] = rows.filter((entry) => (entry?.kind === 'package' || entry?.kind === 'workspace')
      && typeof entry.edit === 'boolean' && typeof entry.dir === 'string' && path.isAbsolute(entry.dir) && exists(entry)).slice(0, LIMIT);
    if (items.length !== rows.length) {
      try { save(items); } catch { /* the pruned list is still usable */ }
    }
    return items;
  };
  const open = (item: RecentOpen): boolean => {
    const items = read(), key = recentKey(item);
    if (items[0] && recentKey(items[0]) === key && items[0].edit === item.edit) return false;
    save([item, ...items.filter((entry) => recentKey(entry) !== key)].slice(0, LIMIT));
    return true;
  };
  return { read, open };
}

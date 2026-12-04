import fs from 'node:fs';
import path from 'node:path';

/** Resolve the existing part of a path, even when the folder to be created is missing. */
export function resolveFolder(dir: string): string {
  try { return fs.realpathSync.native(dir); }
  catch (error) {
    const parent = path.dirname(dir);
    if (parent === dir || !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    return path.join(resolveFolder(parent), path.basename(dir));
  }
}

/** Keep an unavailable path as given so the web app can still report it. */
export function realFolder(dir: string): string {
  try { return resolveFolder(dir); } catch { return dir; }
}

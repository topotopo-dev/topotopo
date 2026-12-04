import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseUpdateInfo } from 'electron-updater/out/providers/Provider.js';
import { verifyInstaller } from './updates.cjs';

const [output, ffmpegSource, flag, notes, ...extra] = process.argv.slice(2);
try {
  if (!output || !ffmpegSource || (flag !== undefined && flag !== '--draft') || Boolean(flag) !== Boolean(notes) || extra.length) {
    throw new Error('Run node desktop/release.mjs <build-output-folder> <FFmpeg-source-archive> [--draft <release-notes-file>].');
  }
  const { version } = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
  const app = path.resolve(output, 'app');
  const manifest = path.join(app, 'latest.yml');
  const requireFile = file => {
    const info = fs.statSync(file, { throwIfNoEntry: false });
    if (!info?.isFile() || !info.size) throw new Error(`The release requires ${file}.`);
    return info;
  };
  requireFile(manifest);
  const latest = parseUpdateInfo(fs.readFileSync(manifest, 'utf8'), 'latest.yml', manifest);
  const entry = latest.files?.[0];
  if (latest.version !== version || latest.files?.length !== 1 ||
      !['x64', 'arm64'].some(arch => entry?.url === `TopoTopo-Setup-${version}-${arch}.exe`) ||
      latest.path !== entry.url || latest.sha512 !== entry.sha512) {
    throw new Error(`latest.yml must describe the TopoTopo installer for version ${version}.`);
  }
  const installer = path.join(app, entry.url);
  const source = path.resolve(ffmpegSource);
  if (path.basename(source) !== `TopoTopo-FFmpeg-source-${version}.tar.gz`) {
    throw new Error(`Name the FFmpeg source archive TopoTopo-FFmpeg-source-${version}.tar.gz.`);
  }
  const assets = [installer, installer + '.blockmap', manifest, source];
  assets.forEach(requireFile);
  const digest = createHash('sha512');
  for await (const chunk of fs.createReadStream(installer)) digest.update(chunk);
  if (entry.size !== requireFile(installer).size || entry.sha512 !== digest.digest('base64')) {
    throw new Error('The installer does not match latest.yml.');
  }
  for (const asset of assets) console.log(asset);
  if (flag === '--draft') {
    const notesFile = path.resolve(notes);
    requireFile(notesFile);
    const error = await verifyInstaller(installer);
    if (error !== null) throw new Error(error);
    execFileSync('gh', ['release', 'create', `v${version}`, '--repo', 'topotopo-dev/topotopo',
      '--verify-tag', '--draft', '--notes-file', notesFile, ...assets], { stdio: 'inherit' });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

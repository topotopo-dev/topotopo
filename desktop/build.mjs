// Build the Windows app from the same engine files that npm ships.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import builder from 'electron-builder';

const [target, nodeFolder, outputFolder] = process.argv.slice(2);
if (process.platform !== 'win32' || !['dir', 'nsis'].includes(target) || !nodeFolder || !outputFolder || !process.env.npm_execpath) {
  throw new Error('On Windows, run npm run unpack or npm run installer with -- <official Node distribution folder> <new output folder>');
}
const desktop = import.meta.dirname;
const repo = path.dirname(desktop);
const invocationDir = process.env.INIT_CWD ?? process.cwd();
const node = path.resolve(invocationDir, nodeFolder, 'node.exe');
const license = path.resolve(invocationDir, nodeFolder, 'LICENSE');
fs.accessSync(license);
const runtime = JSON.parse(execFileSync(node, ['-p', 'JSON.stringify({ version: process.versions.node, arch: process.arch })'], { encoding: 'utf8' }));
const [major, minor] = runtime.version.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) throw new Error('Node 22.18 or newer is required');
if (!['x64', 'arm64'].includes(runtime.arch)) throw new Error('A Windows x64 or arm64 Node distribution is required');
const output = path.resolve(invocationDir, outputFolder);
fs.mkdirSync(output); // A new folder keeps a previous build intact.
const engine = path.join(output, 'engine');
fs.mkdirSync(engine);
const npm = (args, cwd) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: 'inherit' });
npm(['pack', '--pack-destination', output], repo);
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
const tarball = path.join(output, `${pkg.name}-${pkg.version}.tgz`);
execFileSync('tar.exe', ['-xf', tarball, '-C', engine, '--strip-components=1'], { stdio: 'inherit' });
fs.copyFileSync(path.join(repo, 'package-lock.json'), path.join(engine, 'package-lock.json'));
npm(['ci', '--omit=dev', `--cpu=${runtime.arch}`, '--ignore-scripts', '--no-audit', '--no-fund'], engine);
fs.copyFileSync(node, path.join(engine, 'node.exe'));
fs.copyFileSync(license, path.join(engine, 'LICENSE.node'));

await builder.build({
  projectDir: desktop,
  targets: builder.Platform.WINDOWS.createTarget(target, builder.archFromString(runtime.arch)),
  publish: 'never',
  config: {
    directories: { output: path.join(output, 'app') },
    extraMetadata: { version: pkg.version },
    // electron-builder filters node_modules from extraResources. The separate Node
    // runtime needs its full locked production tree, including the viewer's assets.
    afterPack({ appOutDir }) {
      fs.cpSync(engine, path.join(appOutDir, 'resources', 'engine'), { recursive: true });
    },
  },
});

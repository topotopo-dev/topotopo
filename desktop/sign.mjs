import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const simplySign = 'Log in to SimplySign, then run the build again.';

export function windowsReleaseOptions(sign) {
  return {
    publish: sign ? { provider: 'github', owner: 'topotopo-dev', repo: 'topotopo' } : null,
    forceCodeSigning: Boolean(sign),
    win: {
      signExecutable: Boolean(sign),
      ...(sign && { signtoolOptions: { sign, signingHashAlgorithms: ['sha256'] } }),
    },
  };
}

export function createSignHook({ thumbprint, tool = 'signtool.exe', timeout = 90_000 }) {
  if (!/^[\da-f]{40}$/i.test(thumbprint ?? '')) {
    throw new Error('Set TOPOTOPO_SIGN_SHA1 to the 40-digit signing certificate thumbprint.');
  }
  if (tool !== 'signtool.exe' && !path.isAbsolute(tool)) {
    throw new Error('Set TOPOTOPO_SIGN_TOOL to the full path to SignTool.');
  }
  // A build can use a Node script as its signing tool, including in offline tests.
  const command = tool.endsWith('.cjs') ? [process.execPath, tool] : [tool];
  return async ({ path: file }) => {
    if (/(?:^|[\\/])resources[\\/]engine(?:[\\/]|$)/i.test(file)) return;
    try {
      await run(command[0], [...command.slice(1), 'sign', '/sha1', thumbprint, '/tr',
        'http://time.certum.pl', '/td', 'sha256', '/fd', 'sha256', file], { timeout, windowsHide: true });
    } catch (error) {
      const name = path.basename(file);
      if (error.killed) throw new Error(`Signing ${name} timed out. ${simplySign}`);
      if (error.code === 'ENOENT') throw new Error('SignTool could not start. Set TOPOTOPO_SIGN_TOOL to its full path.');
      const output = error.stderr?.trim() || error.stdout?.trim();
      if (output) throw new Error(`Signing ${name} failed: ${output.split(/[\r\n]+/).at(-1).trim()}`);
      throw new Error(`Signing ${name} failed. ${simplySign}`);
    }
  };
}

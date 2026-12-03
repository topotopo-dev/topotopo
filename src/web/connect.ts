import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const windows = process.platform === 'win32';

/** Look only on PATH. The package folder is the command's working folder, not a place to find executables. */
export function commandOnPath(name: string): string | null {
  const suffixes = windows ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((ext) => /^\.(?:com|exe|bat|cmd)$/i.test(ext)) : [''];
  for (const entry of (process.env.PATH ?? '').split(path.delimiter)) {
    const dir = windows ? entry.replace(/^"(.*)"$/, '$1') : entry;
    if (!path.isAbsolute(dir)) continue;
    for (const ext of suffixes) {
      const file = path.join(dir, name + ext);
      try {
        if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
        if (!windows) fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch { /* try the next PATH entry */ }
    }
  }
  return null;
}

const quotePath = (value: string) => windows
  ? '"' + value.replace(/[`$]/g, (char) => '`' + char) + '"'
  : '"' + value.replace(/[\\"$`]/g, '\\$&') + '"';

export function agentConnection(engine: { node: string; cli: string } | null, folder?: string) {
  const launch = engine ? [engine.node, engine.cli] : [
    ...(windows ? ['cmd', '/c'] : []),
    ...(commandOnPath('topotopo') ? ['topotopo'] : ['npx', '-y', 'topotopo']),
  ];
  const mcp = ['mcp', ...(folder ? ['--package', folder] : [])];
  const [command, ...args] = [...launch, ...mcp];
  const line = [...(engine ? launch.map(quotePath) : launch), 'mcp', ...(folder ? ['--package', quotePath(folder)] : [])];
  return { commandLine: `claude mcp add topotopo -- ${line.join(' ')}`, server: { command, args }, forPackage: !!folder };
}

export function addToClaude(claude: string, folder: string, server: ReturnType<typeof agentConnection>['server']) {
  const args = ['mcp', 'add', 'topotopo', '--', server.command, ...server.args];
  // An npm shim can call node by name while its working folder belongs to the package.
  const env = { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' };
  const options = { cwd: folder, env, windowsHide: true, timeout: 15_000, maxBuffer: 128 * 1024 };
  return new Promise<{ ok: boolean; message: string }>((resolve) => {
    const done = (error: Error | null, stdout: string, stderr: string) => {
      if (!error) resolve({ ok: true, message: 'TopoTopo was added to Claude Code. Start Claude Code in this package folder.' });
      else if (/already exists/i.test(stdout + stderr)) resolve({ ok: false, message: 'A server named TopoTopo is already registered in Claude Code for this folder.' });
      else resolve({ ok: false, message: 'Claude Code could not add TopoTopo. Run the command above to see the error.' });
    };
    if (windows && /\.(bat|cmd)$/i.test(claude)) {
      // cmd expands each variable once inside quotes, with delayed expansion off. Keep paths out of shell syntax.
      const values = [claude, ...args];
      const refs = values.map((_, i) => `"%TOPOTOPO_CONNECT_ARG_${i}%"`);
      const batchEnv = { ...env, ...Object.fromEntries(values.map((value, i) => [`TOPOTOPO_CONNECT_ARG_${i}`, value])) };
      const cmd = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
      execFile(cmd, ['/d', '/v:off', '/s', '/c', `"${refs.join(' ')}"`], { ...options, env: batchEnv, windowsVerbatimArguments: true }, done);
    } else {
      execFile(claude, args, options, done);
    }
  });
}

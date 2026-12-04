import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { addLines, MCP_CONFIG, writeAtomic } from '../package.ts';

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function setUpClaude(folder: string, server: ReturnType<typeof agentConnection>['server']) {
  const file = path.join(folder, MCP_CONFIG);
  const unreadable = { status: 400, message: "This folder's .mcp.json could not be read. Fix or remove it, then try again." };
  let settings: unknown = {}, mode = 0o600;
  try {
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (existing) {
      if (!existing.isFile()) return unreadable;
      settings = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      mode = existing.mode & 0o777;
    }
  } catch { return unreadable; }
  if (!isRecord(settings)) return unreadable;
  const servers = Object.hasOwn(settings, 'mcpServers') ? settings.mcpServers : {};
  if (!isRecord(servers)) return unreadable;

  try {
    // Keep machine-specific paths out of Git before writing them.
    addLines(path.join(folder, '.gitignore'), [MCP_CONFIG]);
    if (isDeepStrictEqual(servers.topotopo, server)) {
      return { status: 200, message: 'TopoTopo is already set up for Claude Code in this folder.' };
    }
    writeAtomic(file, JSON.stringify({ ...settings, mcpServers: { ...servers, topotopo: server } }, null, 2) + '\n', mode);
    return {
      status: 200,
      message: 'TopoTopo is set up for Claude Code in this package folder. Open this folder in Claude Code (in the Claude app: Code, then choose the folder; in a terminal: run claude there) and allow the topotopo server if it asks.',
    };
  } catch {
    return { status: 500, message: 'Could not save Claude Code setup in this folder. Check that the folder is writable, then try again.' };
  }
}

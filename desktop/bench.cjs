'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const MAX_ARCHIVE = 25 * 1024 * 1024;

// Only a Bench run identifier crosses the browser/desktop boundary. Never open
// a URL or a file path supplied by a protocol link.
function benchArgument(argv) {
  const links = argv.filter(arg => /^topotopo:/i.test(arg));
  if (!links.length) return undefined;
  const match = /^topotopo:\/\/bench\/([0-9a-f]{24})$/i.exec(links[0]);
  return links.length === 1 && match ? { kind: 'bench', key: match[1].toLowerCase() } : null;
}

async function importBench(key, unpack, signal, request = fetch) {
  if (typeof key !== 'string' || !/^[0-9a-f]{24}$/.test(key)) throw new Error('Invalid Bench run');
  const response = await request('https://bench.topotopo.dev/run/' + key + '/project.topo', {
    redirect: 'error', credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > MAX_ARCHIVE) {
    await response.body?.cancel();
    throw new Error('Bench project unavailable');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_ARCHIVE) throw new Error('Bench project too large');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, size);
  if (size < 4 || bytes.readUInt32LE(0) !== 0x04034b50) throw new Error('Expected a portable Bench project');
  signal.throwIfAborted();
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'topotopo-bench-'));
  const archive = path.join(temp, 'project.topo');
  try {
    await fs.writeFile(archive, bytes, { flag: 'wx' });
    signal.throwIfAborted();
    // The engine validates and unpacks into its content-addressed imports
    // folder. Only the persistent manifest is handed to the editor and OS.
    return await unpack(archive);
  } finally {
    await fs.unlink(archive).catch(() => {});
    await fs.rmdir(temp).catch(() => {});
  }
}

module.exports = { benchArgument, importBench };

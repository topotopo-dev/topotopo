// The official Library's small search index and on-demand, verified portable downloads.
// No query or project data leaves this machine.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ID_RE } from '../graph/scope.ts';
import { writeAtomic } from '../package.ts';
import type { StopSignal } from './types.ts';
import type { LibraryField, SearchAsset, SearchRun, TagDirectory } from '../library-search.mjs';
import { topotopoHome } from './open.ts';
import { MAX_BYTES } from './portable-zip.ts';
import { TOPOTOPO_VERSION } from './version.ts';

const ORIGIN = 'https://bench.topotopo.dev';
const INDEX_URL = ORIGIN + '/library-index.json';
const INDEX_LIMIT = 8 * 1024 * 1024;
const CACHE_AGE = 24 * 60 * 60 * 1000;
const KEY = /^[a-f0-9]{24}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export interface PublicRun extends SearchRun {
  id: string;
  edition?: string;
  sha256: string;
  bytes: number;
}

export interface PublicAsset extends SearchAsset { runs: PublicRun[] }
export interface PublicCatalogue {
  schema: 1;
  release: string;
  tagDirectory: TagDirectory;
  assets: PublicAsset[];
}

interface CatalogueCache { app: string; fetchedAt: number; catalogue: PublicCatalogue }
export interface CatalogueResult {
  catalogue: PublicCatalogue;
  source: 'network' | 'cache';
  fetchedAt: number;
  warning?: string;
}

export interface PublicVersion { asset: PublicAsset; run: PublicRun }

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === 'string';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const optional = (v: unknown, check: (v: unknown) => boolean) => v === undefined || check(v);
const scores = (v: unknown) => record(v) && Object.values(v).every(s => finite(s) && s >= 0 && s <= 100);
const digest = (r: Record<string, unknown>) => string(r.sha256) && SHA256.test(r.sha256)
  && finite(r.bytes) && Number.isSafeInteger(r.bytes) && r.bytes > 0 && r.bytes <= MAX_BYTES;

function field(v: unknown): v is LibraryField {
  return record(v) && string(v.id) && !!v.id && string(v.label) && Object.hasOwn(v, 'value')
    && optional(v.desc, string) && optional(v.min, finite) && optional(v.max, finite) && optional(v.step, finite)
    && optional(v.options, x => Array.isArray(x) && x.every(y => string(y) || finite(y)));
}

/** Validate every selection and all data consumed by the shared search before accepting a new release. */
export function parsePublicCatalogue(v: unknown): PublicCatalogue {
  const invalid = () => { throw new Error('invalid or unsupported official Library catalogue'); };
  if (!record(v) || v.schema !== 1 || !string(v.release) || !v.release || v.release.length > 128
    || !record(v.tagDirectory) || !Array.isArray(v.assets)) return invalid();
  for (const tag of Object.values(v.tagDirectory))
    if (!record(tag) || !string(tag.facet) || !Array.isArray(tag.aliases) || !tag.aliases.every(string)) return invalid();

  const ids = new Set<string>(), keys = new Set<string>();
  for (const a of v.assets) {
    if (!record(a) || !string(a.id) || !ID_RE.test(a.id) || ids.has(a.id) || !string(a.title) || !string(a.category)
      || !optional(a.subject, string) || !Array.isArray(a.runs) || !a.runs.length) return invalid();
    ids.add(a.id);
    for (const r of a.runs) {
      if (!record(r) || !string(r.id) || !string(r.key) || !KEY.test(r.key) || keys.has(r.key)
        || !digest(r) || !scores(r.tags) || !optional(r.related, scores) || !Array.isArray(r.fields) || !r.fields.every(field)
        || new Set(r.fields.map(f => f.id)).size !== r.fields.length || !optional(r.model, string) || !optional(r.effort, string)
        || !optional(r.title, string) || !optional(r.edition, string) || !optional(r.date, string)) return invalid();
      keys.add(r.key);
    }
  }
  return v as unknown as PublicCatalogue;
}

export function publicVersion(catalogue: PublicCatalogue, key: unknown): PublicVersion {
  if (!string(key) || !KEY.test(key)) throw new Error('Choose an exact Library version key (24 lowercase hexadecimal characters) from library search.');
  for (const asset of catalogue.assets) {
    const run = asset.runs.find(r => r.key === key);
    if (run) return { asset, run };
  }
  throw new Error(`Library version "${key}" was not found in release ${catalogue.release}. Refresh the catalogue and search again.`);
}

function downloadUrl(key: string) {
  if (!KEY.test(key)) throw new Error('invalid Library version key');
  return ORIGIN + '/run/' + key + '/project.topo';
}

export function publicVersionLinks(asset: PublicAsset, run: PublicRun) {
  if (!ID_RE.test(asset.id)) throw new Error('invalid Library asset ID');
  const download = downloadUrl(run.key), dir = ORIGIN + '/run/' + run.key;
  return { page: ORIGIN + '/#/library/' + asset.id + '/' + run.key, download, thumbnail: dir + '/thumb.png', preview: dir + '/final.glb' };
}

export function checkLibraryStop(signal?: StopSignal) {
  if (signal?.aborted) throw new Error('Library request cancelled.');
}

async function getBytes(fetcher: typeof fetch, url: string, limit: number, timeout: number, signal?: StopSignal): Promise<Buffer> {
  checkLibraryStop(signal);
  const deadline = AbortSignal.timeout(timeout);
  const abort = signal instanceof AbortSignal ? AbortSignal.any([signal, deadline]) : deadline;
  const res = await fetcher(url, { redirect: 'error', credentials: 'omit', signal: abort });
  if (!res.ok || res.redirected || (res.url && res.url !== url)) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`Official Library request failed (HTTP ${res.status}; redirects are not accepted).`);
  }
  const length = res.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
    await res.body?.cancel().catch(() => {});
    throw new Error('Official Library response exceeds its size limit.');
  }
  if (!res.body) throw new Error('Official Library response has no body.');

  const reader = res.body.getReader(), chunks: Uint8Array[] = [];
  let bytes = 0, finished = false;
  try {
    for (;;) {
      checkLibraryStop(signal);
      const { done, value } = await reader.read();
      if (done) { finished = true; break; }
      bytes += value.length;
      if (bytes > limit) throw new Error('Official Library response exceeds its size limit.');
      chunks.push(value);
    }
    checkLibraryStop(signal);
    return Buffer.concat(chunks, bytes);
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export interface LibraryClientOptions {
  home?: string;
  fetch?: typeof fetch;
  appVersion?: string;
  now?: () => number;
}

export class LibraryClient {
  readonly home: string;
  private readonly cache: string;
  private readonly fetcher: typeof fetch;
  private readonly appVersion: string;
  private readonly now: () => number;

  constructor(options: LibraryClientOptions = {}) {
    this.home = path.resolve(options.home ?? topotopoHome());
    this.cache = path.join(this.home, 'library-index.json');
    this.fetcher = options.fetch ?? globalThis.fetch;
    this.appVersion = options.appVersion ?? TOPOTOPO_VERSION;
    this.now = options.now ?? Date.now;
  }

  private cached(): CatalogueCache | undefined {
    try {
      const stat = fs.lstatSync(this.cache);
      if (!stat.isFile() || stat.size > INDEX_LIMIT + 4096) return;
      const parsed = JSON.parse(fs.readFileSync(this.cache, 'utf8'));
      if (!record(parsed) || !string(parsed.app) || !finite(parsed.fetchedAt) || parsed.fetchedAt < 0 || !Number.isFinite(new Date(parsed.fetchedAt).getTime())) return;
      return { app: parsed.app, fetchedAt: parsed.fetchedAt, catalogue: parsePublicCatalogue(parsed.catalogue) };
    } catch { /* missing, obsolete or invalid cache */ }
  }

  /** Refresh when the installed app changes or the catalogue is a day old. Stale data remains usable offline. */
  async catalogue(options: { refresh?: boolean; signal?: StopSignal } = {}): Promise<CatalogueResult> {
    const signal = options.signal, cached = this.cached();
    checkLibraryStop(signal);
    const age = cached ? this.now() - cached.fetchedAt : Infinity;
    if (!options.refresh && cached?.app === this.appVersion && age >= 0 && age < CACHE_AGE)
      return { catalogue: cached.catalogue, source: 'cache', fetchedAt: cached.fetchedAt };

    let catalogue: PublicCatalogue;
    try {
      const bytes = await getBytes(this.fetcher, INDEX_URL, INDEX_LIMIT, 15_000, signal);
      catalogue = parsePublicCatalogue(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    } catch (e: any) {
      checkLibraryStop(signal);
      if (cached) return { catalogue: cached.catalogue, source: 'cache', fetchedAt: cached.fetchedAt, warning: `Library refresh failed; using cached release. ${e.message}` };
      throw new Error(`The official Library catalogue is unavailable. Connect once to download it and try again. ${e.message}`);
    }
    checkLibraryStop(signal);
    const fetchedAt = this.now();
    try {
      fs.mkdirSync(this.home, { recursive: true });
      writeAtomic(this.cache, JSON.stringify({ app: this.appVersion, fetchedAt, catalogue }), 0o600);
    } catch (e: any) {
      return { catalogue, source: 'network', fetchedAt, warning: `Could not cache the Library catalogue for offline use: ${e.message}` };
    }
    return { catalogue, source: 'network', fetchedAt };
  }

  /** The caller has selected this version; do not download other editions, previews or images. */
  async download(run: PublicRun, signal?: StopSignal): Promise<Buffer> {
    if (!digest(run as unknown as Record<string, unknown>)) throw new Error('invalid Library download size or SHA-256');
    const data = await getBytes(this.fetcher, downloadUrl(run.key), run.bytes, 120_000, signal);
    if (data.length !== run.bytes) throw new Error('Library download has the wrong byte count.');
    if (createHash('sha256').update(data).digest('hex') !== run.sha256) throw new Error('Library download SHA-256 did not match.');
    checkLibraryStop(signal);
    return data;
  }
}

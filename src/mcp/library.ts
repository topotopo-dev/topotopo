// Official Library discovery and local, editable imports. Local package search remains the workspace tool's search.
import path from 'node:path';
import { libraryAssets, makeSearch } from '../library-search.mjs';
import type { LibraryField } from '../library-search.mjs';
import { LibraryClient, checkLibraryStop, publicVersion, publicVersionLinks } from '../host/public-library.ts';
import type { CatalogueResult } from '../host/public-library.ts';
import { assembleLibraryScene, importLibraryVersion, reopenLibraryProject } from '../host/library-project.ts';
import type { PreparedProject } from '../host/library-project.ts';
import { packPortable } from '../host/portable.ts';
import type { Session } from '../session.ts';
import type { StopSignal } from '../host/types.ts';
import type { ToolCall, ToolDef, ToolResult } from './tools.ts';

export interface OpenLibraryOptions { expected: Session; signal?: StopSignal }

export interface LibraryToolHost {
  session(): Session;
  open(dir: string, options: OpenLibraryOptions): Promise<unknown>;
}

const text = (value: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
const status = (r: CatalogueResult) => ({
  release: r.catalogue.release, catalogueSource: r.source, fetchedAt: new Date(r.fetchedAt).toISOString(),
  ...(r.warning ? { warning: r.warning } : {}),
});

function relevantFields(fields: LibraryField[], query: string, tags: string[]) {
  const words = [query, ...tags].join(' ').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1);
  const score = (f: LibraryField) => {
    const name = f.id.toLowerCase() + ' ' + f.label.toLowerCase();
    const other = ((f.desc ?? '') + ' ' + String(f.value) + ' ' + (f.options ?? []).join(' ')).toLowerCase();
    return words.reduce((n, w) => n + (name.includes(w) ? 2 : other.includes(w) ? 1 : 0), 0);
  };
  return [...fields].sort((a, b) => score(b) - score(a)).slice(0, 8).map(({ id, label, value, min, max, options }) => ({ id, label, value, min, max, options }));
}

function search(r: CatalogueResult, a: any) {
  const query = a.query ?? '', tags = a.tags ?? [], limit = a.limit ?? 5;
  if (typeof query !== 'string' || !Array.isArray(tags) || !tags.every(t => typeof t === 'string'))
    throw new Error('Library search expects a string query and a list of tag names.');
  if ([a.model, a.effort, a.category].some(v => v !== undefined && typeof v !== 'string')
    || (a.tunable !== undefined && typeof a.tunable !== 'boolean'))
    throw new Error('Search filters need text for model, effort and category, and true or false for tunable.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new Error('Search limit must be from 1 to 25.');
  const min = a.minMatch === undefined ? 2 : a.minMatch;
  if (!Number.isInteger(min) || min < 0 || min > 4) throw new Error('minMatch must be an integer from 0 to 4.');
  if (a.matchTag !== undefined && typeof a.matchTag !== 'string') throw new Error('matchTag must be a tag name.');
  for (const t of tags) if (!Object.hasOwn(r.catalogue.tagDirectory, t)) throw new Error(`Unknown Library tag "${t}". Use the free-text query to search for it.`);
  const matcher = makeSearch(r.catalogue.assets, r.catalogue.tagDirectory);
  const plan = matcher.explore(query, tags, { min, choice: a.matchTag });
  const choices = plan.hits.map(hit => hit.label);
  if (a.matchTag && !choices.includes(a.matchTag))
    throw new Error('Choose a matchTag from the tagChoices returned by this query.');
  const cards = libraryAssets(r.catalogue.assets, plan.rank, {
    model: a.model, effort: a.effort, category: a.category, tunable: a.tunable,
  });
  const matches = cards.slice(0, limit).map(({ asset, cover, matches }) => {
    const evidence = plan.match(cover);
    const reason = !evidence ? matcher.reasons(query, cover, tags)
      : 'parts' in evidence ? evidence.parts.map(p => p.level ? p.label : 'No match for ' + p.label)
      : 'title' in evidence ? ['Name match'] : 'label' in evidence ? [evidence.label] : ['No matching tag'];
    return {
      asset: asset.id, title: asset.title, category: asset.category, edition: cover.edition, key: cover.key,
      ...(cover.model ? { model: cover.model } : {}), ...(cover.effort ? { effort: cover.effort } : {}),
      reason: reason.length ? reason.slice(0, 4).join(', ') : (matcher.highlights(cover, 3).join(', ') || asset.category),
      ...(evidence ? { evidence } : {}), matchingVersions: matches.length,
      controls: relevantFields(cover.fields, query, tags), controlCount: cover.fields.length,
      links: publicVersionLinks(asset, cover),
    };
  });
  return text({ ...status(r), total: cards.length, matches, ...(choices.length ? {
    minMatch: min, matchTag: plan.pick, tagChoices: choices.slice(0, 25), tagChoiceCount: choices.length,
    tagMode: plan.pick ? 'single' : plan.both ? 'both' : 'any',
  } : {}) });
}

const triplet = { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } };
const keySchema = { type: 'string', pattern: '^[a-f0-9]{24}$', description: 'exact version key from Library search' };

export function libraryTool(host: LibraryToolHost, client = new LibraryClient()): ToolDef {
  const prepared = (p: PreparedProject) => ({
    directory: p.dir, manifest: p.manifest, graph: p.graph, points: p.points, primitives: p.primitives,
    ...(p.warnings.length ? { warnings: p.warnings.slice(0, 10) } : {}),
  });
  const open = async (before: Session, project: PreparedProject, call?: ToolCall) => {
    // Keep the project that was open at the beginning of a request if it fails, gets cancelled or the user switches it.
    try {
      checkLibraryStop(call?.signal);
      if (host.session() !== before) throw new Error('The open package changed during the Library request. Try again from the package you want to use.');
      await host.open(project.dir, { expected: before, signal: call?.signal });
    } catch (e) {
      project.discard();
      throw e;
    }
  };

  return {
    name: 'library',
    description: 'Search the official TopoTopo Library and bring its editable published 3D assets into your local project workflow. ' +
      'search {query?,tags?,minMatch?,matchTag?,category?,model?,effort?,tunable?,limit?} returns five matching versions with reasons, controls and exact links by default. Local cached search works offline. ' +
      'refresh updates the public catalogue. import {key} downloads only the exact chosen version, verifies it and opens a fresh editable copy. ' +
      'assemble {title?,placements:[{id,key,position?,rotation?,scale?,controls?}]} creates and opens a new editable scene, one bundled project per selected version, separate transforms and asset controls per placement. ' +
      'Positions are metres (Y up), rotations degrees, scales scalar or XYZ. Set actual asset control IDs and values. ' +
      'Use edit for subsequent variable changes. save {path} writes a portable .topo archive of the open package to a new file, and open {path} opens a fresh editable copy from a local .topo archive, also offline. ' +
      'For registered local libraries and built-in packages use workspace {action:"search"}.',
    inputSchema: {
      type: 'object', required: ['action'],
      properties: {
        action: { type: 'string', enum: ['search', 'refresh', 'import', 'assemble', 'save', 'open'] },
        query: { type: 'string', description: 'Words describing an object, setting, use, colour, style or mood (search)' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Exact tags that must match the same version (search)' },
        minMatch: { type: 'integer', minimum: 0, maximum: 4, default: 2, description: 'For tag queries: 0 includes unmatched items, 1 loose, 2 relevant, 3 strong, 4 defining. Explicit tags stay required.' },
        matchTag: { type: 'string', description: 'Pick a label from tagChoices to narrow a fragment or try one side of a pair. Empty string selects all suggestions or both tags of a pair.' },
        category: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' },
        tunable: { type: 'boolean', description: 'Require visible asset controls in search results' },
        limit: { type: 'integer', minimum: 1, maximum: 25, default: 5 },
        key: keySchema,
        title: { type: 'string', description: 'New scene title (assemble)' },
        placements: {
          type: 'array', minItems: 1,
          items: {
            type: 'object', required: ['id', 'key'],
            properties: {
              id: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]{0,47}$', description: 'Unique placement name, such as bench_left' },
              key: keySchema, position: triplet, rotation: triplet,
              scale: { anyOf: [{ type: 'number' }, triplet] },
              controls: { type: 'object', description: 'Existing control IDs and desired values for this one placement' },
            },
          },
        },
        path: { type: 'string', description: 'Local .topo archive path, absolute or relative to the open package (save or open)' },
      },
    },
    run: async (a, call) => {
      const before = host.session(), signal = call?.signal;
      checkLibraryStop(signal);
      if (a.action === 'save' || a.action === 'open') {
        if (typeof a.path !== 'string' || !a.path.endsWith('.topo')) throw new Error('Give the path to a portable .topo file.');
        const file = path.resolve(before.dir, a.path);
        if (a.action === 'save') {
          const bytes = packPortable(before.dir, file, false, true);
          return text({ saved: file, bytes });
        }
        const project = await reopenLibraryProject(client.home, file, signal);
        await open(before, project, call);
        return text({ opened: file, ...prepared(project) });
      }

      if (!['search', 'refresh', 'import', 'assemble'].includes(a.action)) throw new Error('Choose a Library action: search, refresh, import, assemble, save or open.');
      const r = await client.catalogue({ refresh: a.action === 'refresh', signal });
      switch (a.action) {
        case 'search': return search(r, a);
        case 'refresh': return text({ ...status(r), assets: r.catalogue.assets.length, versions: r.catalogue.assets.reduce((n, asset) => n + asset.runs.length, 0) });
        case 'import': {
          const chosen = publicVersion(r.catalogue, a.key);
          const project = await importLibraryVersion(client, chosen, signal);
          await open(before, project, call);
          return text({ ...prepared(project), asset: chosen.asset.id, key: chosen.run.key, links: publicVersionLinks(chosen.asset, chosen.run) });
        }
        case 'assemble': {
          if (!Array.isArray(a.placements) || !a.placements.length || a.placements.some(p => !p || typeof p.id !== 'string'))
            throw new Error('Assemble needs placements, each with a unique id and a version key.');
          if (a.title !== undefined && (typeof a.title !== 'string' || !a.title.trim())) throw new Error('Give the new scene a title.');
          const placements = a.placements.map(p => ({ id: p.id, version: publicVersion(r.catalogue, p.key), position: p.position, rotation: p.rotation, scale: p.scale, controls: p.controls }));
          const project = await assembleLibraryScene(client, a.title ?? 'Library scene', placements, { signal, progress: call?.progress });
          await open(before, project, call);
          return text({
            ...prepared(project), placements: project.placements,
            next: 'Use edit with an op "vars" and the returned variable names to move or customize individual placements. Use library save to make a portable .topo.',
          });
        }
      }
      throw new Error('Unknown Library action.');
    },
  };
}

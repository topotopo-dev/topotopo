// Check generated docs against the registry, built-in packages and example cards. The reference must list every
// node type and agree with the CLI help. Both Markdown files ship with the package.
//   node test/docs.ts
import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';
import { EXAMPLES_MD, examplesMarkdown, readDoc, readNodesMd, referenceMarkdown } from '../scripts/gen-docs.ts';
import { Engine } from '../src/graph/engine.ts';
import { allNodeDefs } from '../src/graph/registry.ts';
import { createNodeHost } from '../src/host/node.ts';
import { catalogText, topicText } from '../src/mcp/docs.ts';
import { GODOT_COMMANDS } from '../src/host/godot-commands.ts';
import { UNREAL_COMMANDS } from '../src/host/unreal-commands.ts';
import { ROOT } from './fixtures.ts';

let fail = 0;
const want = await referenceMarkdown();
const have = readNodesMd();
if (have === want) console.log('docs: docs/nodes.md is up to date');
else {
  fail++;
  if (have === null) console.log('FAIL docs/nodes.md is missing: run npm run docs');
  else {
    const a = have.split('\n'), b = want.split('\n');
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    console.log(`FAIL docs/nodes.md is stale (node definitions changed): run npm run docs`);
    console.log(`  first difference at line ${i + 1}:`);
    console.log(`    file:      ${a[i] === undefined ? '(end of file)' : a[i].slice(0, 160)}`);
    console.log(`    generated: ${b[i] === undefined ? '(end of file)' : b[i].slice(0, 160)}`);
  }
}

const exWant = examplesMarkdown(), exHave = readDoc(EXAMPLES_MD);
if (exHave === exWant) console.log('docs: docs/examples.md is up to date');
else {
  fail++;
  const a = (exHave ?? '').split('\n'), b = exWant.split('\n');
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  console.log(`FAIL docs/examples.md is ${exHave === null ? 'missing' : 'stale (an example or its card changed)'}: run npm run docs`);
  if (exHave !== null) {
    console.log(`  first difference at line ${i + 1}:`);
    console.log(`    file:      ${a[i] === undefined ? '(end of file)' : a[i].slice(0, 160)}`);
    console.log(`    generated: ${b[i] === undefined ? '(end of file)' : b[i].slice(0, 160)}`);
  }
}

// Reference: the "## Node types" table names every (non-deprecated) built-in node type in backticks
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const reference = fs.readFileSync(path.join(ROOT, 'REFERENCE.md'), 'utf8').replace(/\r\n/g, '\n');
const a = reference.indexOf('\n## Node types'), b = reference.indexOf('\n## ', a + 1);
const defs = allNodeDefs().filter((d) => !d.deprecated);
if (a < 0) { fail++; console.log('FAIL REFERENCE.md has no "## Node types" section'); }
else {
  const listed = new Set([...reference.slice(a, b < 0 ? undefined : b).matchAll(/`([A-Za-z0-9_]+)`/g)].map((m) => m[1]));
  const missing = defs.filter((d) => !listed.has(d.type)).map((d) => `${d.type} (${d.category})`);
  if (missing.length) { fail++; console.log(`FAIL REFERENCE.md node table misses ${missing.length} node type(s): ${missing.join(', ')}`); }
  else console.log(`docs: REFERENCE.md node table lists all ${defs.length} node types`);
}
for (const m of (readme + '\n' + reference).matchAll(/(\d+)\+ node types/g))
  if (Number(m[1]) > defs.length) { fail++; console.log(`FAIL documentation claims "${m[0]}" but the registry has ${defs.length}`); }

// the help topic "godot" and the reference's Godot section name every command of the cook for Godot as it is
const topic = topicText('godot') ?? '';
const unsaid = GODOT_COMMANDS.filter((c) => !topic.includes(`topotopo ${c.usage}`) || !reference.includes(`topotopo ${c.usage}`)).map((c) => c.usage.split(' ').slice(0, 2).join(' '));
if (!topic || unsaid.length) { fail++; console.log(`FAIL the help topic "godot" or REFERENCE.md misses ${unsaid.join(', ') || 'the topic itself'}`); }
else console.log(`docs: the help topic "godot" and REFERENCE.md list all ${GODOT_COMMANDS.length} Godot commands`);

// the same for the cook for Unreal
const unrealTopic = topicText('unreal') ?? '';
const unsaidUnreal = UNREAL_COMMANDS.filter((c) => !unrealTopic.includes(`topotopo ${c.usage}`) || !reference.includes(`topotopo ${c.usage}`)).map((c) => c.usage.split(' ').slice(0, 2).join(' '));
if (!unrealTopic || unsaidUnreal.length) { fail++; console.log(`FAIL the help topic "unreal" or REFERENCE.md misses ${unsaidUnreal.join(', ') || 'the topic itself'}`); }
else console.log(`docs: the help topic "unreal" and REFERENCE.md list all ${UNREAL_COMMANDS.length} Unreal commands`);

// Both documents also live in node_modules/topotopo, where only shipped files are available.
const { files }: { files: string[] } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const include = files.filter((p) => !p.startsWith('!')).map((p) =>
  fs.statSync(path.join(ROOT, p), { throwIfNoEntry: false })?.isDirectory() ? `${p}/**` : p);
const exclude = files.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
const shipped = fs.globSync(include, { cwd: ROOT, exclude }).map((p) => p.split(path.sep).join('/'))
  .filter((p) => fs.statSync(path.join(ROOT, p)).isFile());
const links = new Set<string>();
for (const doc of [readme, reference]) marked.walkTokens(marked.lexer(doc), (t) => {
  if (t.type === 'link' || t.type === 'image') links.add(t.href);
  if (t.type === 'html') for (const m of t.text.matchAll(/<(?:img|source|a)\b[^>]*?\s(?:src|srcset|href)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))
    links.add(m[1] ?? m[2] ?? m[3]);
});
const unshipped = [...links].filter((href) => {
  if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(href)) return false;
  const target = path.posix.normalize(decodeURIComponent(href.split(/[?#]/, 1)[0])).replace(/\/$/, '');
  return !shipped.some((p) => p === target || p.startsWith(target + '/'));
});
if (unshipped.length) {
  fail++;
  for (const href of unshipped) console.log(`FAIL documentation links to "${href}", which the npm package does not ship`);
} else console.log('docs: README.md and REFERENCE.md relative links and images point to shipped paths');

const ciReference = reference.split('\n## Build in CI\n')[1]?.split('\n## ')[0].trim();
const ciTopic = topicText('ci');
const ciProse = (s: string) => s.replace(/`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
if (!ciReference || !ciTopic) {
  fail++;
  console.log('FAIL REFERENCE.md needs a Build in CI section and help needs a "ci" topic');
} else if (ciReference.split('\n').length >= 25 || ciTopic.split('\n').length > 25 ||
    ciProse(ciReference) !== ciProse(ciTopic.split('\n').slice(1).join('\n').trim())) {
  fail++;
  console.log('FAIL REFERENCE.md and help topic "ci" need the same CI instructions in at most 25 lines each');
} else console.log('docs: REFERENCE.md and help topic "ci" give the same CI instructions');

const check = (ok: boolean, message: string) => {
  if (!ok) fail++;
  console.log(`${ok ? 'docs:' : 'FAIL'} ${message}`);
};
const matches = (search: string) => catalogText(allNodeDefs(), { search }).split('\n')
  .flatMap((line) => /^\s*(?:\[\w+\]\s+)?(\w+)(?: ◦)? — /.exec(line)?.[1] ?? []);
const bar = matches('round bar along a path'), pipe = matches('pipe');
check(bar.includes('sweep') && bar.includes('polywire'),
  `catalog "round bar along a path" lists sweep and polywire (${bar.join(', ') || 'no matches'})`);
check(['tube', 'polywire', 'sweep'].every((name) => pipe.includes(name)),
  `catalog "pipe" lists tube, polywire and sweep (${pipe.join(', ') || 'no matches'})`);
const scatter = matches('scatter')[0], bevel = matches('bevel')[0];
check(scatter === 'scatter', `catalog "scatter" lists scatter first (${scatter ?? 'no matches'})`);
check(bevel === 'poly_bevel', `catalog "bevel" lists poly_bevel first (${bevel ?? 'no matches'})`);

const scriptExample = topicText('script')?.match(/```js\n([\s\S]*?)\n```/)?.[1];
const engine = new Engine(createNodeHost({ workers: 0 }));
const script = scriptExample && await engine.cook({ nodes: { out: { type: 'script', params: { code: scriptExample } } }, output: 'out' });
const geo = script ? script.geo : undefined, uv = geo?.vertices.get('uv');
check(!!script && script.ok && geo?.numPrims === 2 && geo.prims.get('name')?.type === 'string'
  && geo.points.get('weight')?.type === 'float' && uv?.type === 'float' && uv.size === 3,
  `script help example cooks two quads with prim name, point weight and vertex uv (${script ? script.errors.map((e) => e.message).join(', ') || 'cooked' : 'no example'})`);

process.exit(fail ? 1 : 0);

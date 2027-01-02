// Generate the documentation site for https://topotopo.dev from the repository into site/ (gitignored).
//   npm run site          node scripts/gen-site.ts
//   npm run site:check    broken internal links, missing images, unused files, size budget (scripts/check-site.ts)
// Every page is built from files in the repository at build time, so the site cannot drift from them:
//   index.html           interactive lighthouse and six editable Library assets
//   try/                 sample controls and the Ridgewater project
//   get/, docs/          Windows download and the getting started guide
//   nodes/               one page per category from the registered NodeDefs and the outputs of TopoTopo's own packages
//                        (the data of docs/nodes.md)
//   packages/            TopoTopo's own packages: the built-in packages of library/, their outputs with the thumbnails in
//                        library/<name>/thumbs
//   examples/            every examples/*.json with its render, its description and the graph JSON itself
//   releases/            docs/release/v*-release-notes.md converted from Markdown
//   404.html, subscribed.html, CNAME, .nojekyll, robots.txt, sitemap.xml, style.css (scripts/site/style.css), favicon.svg (docs/brand/mark.svg),
//   img/ (the front page's pictures from scripts/site/img)
// Links are relative, so the site works at the domain root, under a sub-path and from the file system; only 404.html,
// which GitHub Pages serves for a missing path at any depth, uses root-absolute links. Only files a page uses are
// copied. .github/workflows/pages.yml builds, checks and deploys the site on every push to main.
import fs from 'node:fs';
import { paper, paperLinkContent } from './site/paper-button.js';
import { localProjects, settings } from './site/try/settings.ts';
import { portableBytes } from '../src/host/portable.ts';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Marked, Renderer } from 'marked';
import type { Token, Tokens } from 'marked';
import '../src/nodes/index.ts';
import { CATEGORY_ORDER, allNodeDefs, getNodeDef } from '../src/graph/registry.ts';
import type { NodeDef, ParamDef } from '../src/graph/types.ts';
import { anchorOf, builtinDefs, thumbOf } from './gen-docs.ts';
import { builtinText, readBuiltin, typesUsed } from './gen-builtin.ts';
import { ROOT, SITE_DIR, SIZE_LIMIT, listFiles } from './check-site.ts';
import { readExamples } from '../src/mcp/examples.ts';
import type { Card } from '../src/mcp/examples.ts';

/** First available example with a render and a card for the CLI walkthrough. */
const HERO = ['market_street', 'unreal_landscape', 'eroded_valley', 'town_from_lots', 'fracture_settle', 'sparks', 'material_set', 'asset_cleanup'];

// ---------------------------------------------------------------------------------------------------------------------
// repository data

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const pkg = JSON.parse(read('package.json'));
const SITE_URL = String(pkg.homepage || 'https://topotopo.dev').replace(/\/+$/, '');
const DOMAIN = new URL(SITE_URL).host;
const REPO = String(pkg.repository?.url || 'https://github.com/topotopo-dev/topotopo').replace(/^git\+/, '').replace(/\.git$/, '');
const BRANCH = 'main';
const CONTACT = /<([^<>\s]+@[^<>\s]+)>/.exec(String(pkg.author ?? ''))?.[1] ?? null;
// Cloudflare Web Analytics (cookieless page views): the site token from the Cloudflare dashboard (the account
// that holds the topotopo.dev zone), Observability → Analytics → Web analytics → topotopo.dev → Manage site. It is public (it ships in every page); empty leaves the beacon out.
const CF_BEACON_TOKEN = 'e166f98611114840beed8a8e61ea96bd';
// The mailing list (Kit, double opt-in): a plain form posting to the list's subscribe endpoint, no third-party script.
const NEWS_FORM = 'https://app.kit.com/forms/10119525/subscriptions';
/** The mailing list's own page (the front page's footer links to it; the other pages carry the NEWS_FORM). */
const NEWS_PAGE = 'https://topotopo.kit.com/54b6b32c3f';
// Pin the verified public installer. Development versions need not be available on GitHub yet.
const WINDOWS_VERSION = '0.8.1';
const GODOT_VERSION = '0.8.1';
const PORTO_SOLE = `${REPO}/releases/download/v0.8.1/topotopo-porto-sole-godot-0.8.1.zip`;
const DOWNLOAD = `${REPO}/releases/download/v${WINDOWS_VERSION}/TopoTopo-Setup-${WINDOWS_VERSION}-x64.exe`;
const YOUTUBE = 'https://www.youtube.com/@topotopodev';
const SOCIAL = [
  { label: 'Discord', href: 'https://discord.gg/8vj94PA84Q', path: 'M6.3 5.2 7 3.8l1.5-.4.8 1.4a15 15 0 0 1 5.4 0l.8-1.4 1.5.4.7 1.4 2 .8c2.1 3.4 3.2 7 3.1 10.7a17 17 0 0 1-6.1 3l-1.4-2.1 2.2-1.1-.6-.5a13 13 0 0 1-9.8 0l-.6.5 2.2 1.1-1.4 2.1a17 17 0 0 1-6.1-3C1.1 13 2.2 9.4 4.3 6ZM6.7 12.4a1.9 2.2 0 1 0 3.8 0 1.9 2.2 0 1 0-3.8 0m6.8 0a1.9 2.2 0 1 0 3.8 0 1.9 2.2 0 1 0-3.8 0' },
  { label: 'YouTube', href: YOUTUBE, path: 'M12 4.5c2.9 0 7.5.1 8.8.6 1.6.6 2.2 2 2.2 6.9s-.6 6.3-2.2 6.9c-1.3.5-5.9.6-8.8.6s-7.5-.1-8.8-.6C1.6 18.3 1 16.9 1 12s.6-6.3 2.2-6.9c1.3-.5 5.9-.6 8.8-.6ZM10 8.6v6.8l6-3.4Z' },
  { label: 'Bluesky', href: 'https://bsky.app/profile/topotopo.dev', path: 'M12 10.6C10 6.7 5 2.5 2.7 2.5c-1.9 0-1.6 2.3-1.5 3.5l.5 4c.4 2.6 2.5 3.3 5.8 2.9-4.9 1-5.4 4.3-1.4 7.4 2.8 2.2 4.6-.6 5.9-4.5 1.3 3.9 3.1 6.7 5.9 4.5 4-3.1 3.5-6.4-1.4-7.4 3.3.4 5.4-.3 5.8-2.9l.5-4c.1-1.2.4-3.5-1.5-3.5C19 2.5 14 6.7 12 10.6Z' },
];

function communityLinks(): string {
  return SOCIAL.map(({ label, href, path }) => `<a href="${esc(href)}" title="${label}" aria-label="${label}"><svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21"><path fill="currentColor" fill-rule="evenodd" d="${path}"/></svg><span>${label}</span></a>`).join('');
}
const COMMIT = (() => {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return null; }
})();

const nodeDefs = allNodeDefs();
const packageOutputs = await builtinDefs();
const defs = [...nodeDefs, ...packageOutputs];
const categories = [...CATEGORY_ORDER, ...[...new Set(defs.map((d) => d.category))].filter((c) => !CATEGORY_ORDER.includes(c)).sort()]
  .filter((c) => defs.some((d) => d.category === c));
// a fixed collation: localeCompare without a locale follows the machine's LANG
const byCat = new Map(categories.map((c) => [c, defs.filter((d) => d.category === c).sort((a, b) => a.type.localeCompare(b.type, 'en'))]));
const catOf = new Map(defs.map((d) => [d.type, d.category]));
const nodeCategories = categories.filter((c) => c !== 'package');
/** Canonical node type of a name or alias used in a graph (null for saved assets and unknown names). */
const resolveType = (t: string) => (catOf.has(t) ? t : getNodeDef(t)?.type ?? null);

const builtin = readBuiltin();
/** The outputs of TopoTopo's own packages, each package's default output aside (it lines the others up). */
const builtinOutputs = builtin.flatMap((k) => k.outputs);
/** docs/nodes.md anchors of the node types (a full name loses its slashes there) */
const byAnchor = new Map(defs.map((d) => [anchorOf(d.type), d.type]));

/** An example (src/mcp/examples.ts): its graph file in the repository, its card when it has one, its render. */
interface Example { name: string; file: string; graph: any; card: Card | null; description: string; types: string[]; nodes: number; render: string | null }
const examples: Example[] = readExamples(path.join(ROOT, 'examples')).map((e) => {
  const name = e.name, graph = e.graph;
  const render = exists(`examples/renders/${name}.png`) ? `examples/renders/${name}.png` : null;
  if (!render) console.warn(`warning: examples/renders/${name}.png is missing (npm run showcase)`);
  const types = [...new Set([...typesUsed(graph)].map((t) => resolveType(t) ?? t))].sort();
  const file = path.relative(ROOT, e.graphFile).split(path.sep).join('/');
  return { name, file, graph, card: e.fits ? e.card : null, description: String(graph.meta?.description ?? graph.description ?? ''), types, nodes: Object.keys(graph.nodes ?? {}).length, render };
});
const usedIn = new Map<string, string[]>();
for (const e of examples) for (const t of e.types) usedIn.set(t, [...(usedIn.get(t) ?? []), e.name]);

const versionKey = (v: string) => v.slice(1).split('.').map((n) => Number(n) || 0);
const releases = fs.readdirSync(path.join(ROOT, 'docs', 'release'))
  .map((f) => /^(v\d+(?:\.\d+)*)-release-notes\.md$/.exec(f))
  .filter((m): m is RegExpExecArray => !!m)
  .map((m) => ({ version: m[1], src: `docs/release/${m[0]}`, out: `releases/${m[1]}.html` }))
  .sort((a, b) => {
    const x = versionKey(a.version), y = versionKey(b.version);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
    return 0;
  });

// ---------------------------------------------------------------------------------------------------------------------
// pages, links and copied files

interface Page { out: string; title: string; description: string; nav: string; abs?: boolean; html?: string }
const pages: Page[] = [];
let cur: Page = { out: 'index.html', title: '', description: '', nav: '' };
/** site path → repository path of every copied file (only what pages use). */
const copies = new Map<string, string>();

const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decodeEntities = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The URL of a site path (with optional #fragment) as seen from the current page. */
function url(to: string): string {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(to)) return to;
  const hash = to.indexOf('#');
  const p = hash < 0 ? to : to.slice(0, hash), frag = hash < 0 ? '' : to.slice(hash);
  if (cur.abs) return '/' + p + frag;
  if (p === cur.out) return frag || path.posix.basename(p);
  return path.posix.relative(path.posix.dirname(cur.out), p) + frag;
}
/** url() escaped for an attribute. */
const u = (to: string) => esc(url(to));

/** Copy a repository file into the site (at the same path unless given) and return its site path. */
function useFile(repoRel: string, siteRel = repoRel): string {
  if (!exists(repoRel)) throw new Error(`gen-site: ${repoRel} does not exist`);
  copies.set(siteRel, repoRel);
  return siteRel;
}

/** Width and height of a PNG or JPEG in the repository (null when it is neither). */
function imageSize(repoRel: string): [number, number] | null {
  const b = fs.readFileSync(path.join(ROOT, repoRel));
  if (b.length >= 24 && b.toString('latin1', 12, 16) === 'IHDR') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
      const marker = b[i + 1];
      // SOF0..SOF15 hold the size, except DHT (c4), JPG (c8) and DAC (cc)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** An <img> of a repository file; `siteRel` is where it is served (the repository path when omitted). */
function img(repoRel: string, alt: string, o: { lazy?: boolean; cls?: string; siteRel?: string } = {}): string {
  const size = imageSize(repoRel);
  return `<img src="${u(useFile(repoRel, o.siteRel))}" alt="${esc(alt)}"${size ? ` width="${size[0]}" height="${size[1]}"` : ''}` +
    `${o.lazy === false ? '' : ' loading="lazy"'} decoding="async"${o.cls ? ` class="${o.cls}"` : ''}>`;
}

/** A picture of the front page: scripts/site/img/<file>, served as img/<file>. */
const homeImg = (file: string, alt: string, o: { lazy?: boolean; cls?: string } = {}) => img(`scripts/site/img/${file}`, alt, { ...o, siteRel: `img/${file}` });

/** Site page of a docs/nodes.md anchor: a category ("generate-nodes") or a node type. */
function nodeTarget(frag: string): string {
  if (!frag) return 'nodes/index.html';
  if (frag.endsWith('-nodes') && byCat.has(frag.slice(0, -'-nodes'.length))) return `nodes/${frag.slice(0, -'-nodes'.length)}.html`;
  const t = byAnchor.get(frag) ?? frag, c = catOf.get(t);
  return c ? `nodes/${c}.html#${t}` : 'nodes/index.html';
}

/** The site path a repository path (+ fragment) maps to, or null when the site has no page for it. */
function siteTarget(repoPath: string, frag: string): string | null {
  const f = frag ? '#' + frag : '';
  if (repoPath === 'docs/nodes.md') return nodeTarget(frag);
  const rel = releases.find((r) => r.src === repoPath);
  if (rel) return rel.out + f;
  if (repoPath === 'examples' || repoPath === 'examples/renders') return 'examples/index.html';
  let m = /^examples\/([\w.-]+)\.json$/.exec(repoPath);
  if (m && examples.some((e) => e.name === m![1])) return `examples/index.html#${m[1]}`;
  if (repoPath === 'library') return 'packages/index.html';
  m = /^library\/([\w-]+)(?:\/graphs\/([\w-]+)\.json)?$/.exec(repoPath);
  if (m && builtin.some((k) => k.name === m![1])) return m[2] && m[2] !== 'lineup' ? `packages/index.html#topotopo/${m[1]}/${m[2]}` : `packages/index.html#${m[1]}`;
  if (/^(examples\/renders|library\/[\w-]+\/thumbs)\/[\w.-]+\.png$/.test(repoPath) && exists(repoPath)) return useFile(repoPath);
  return null;
}

/** GitHub URL of a repository path. */
function repoUrl(repoPath: string, frag = ''): string {
  const isDir = exists(repoPath) && fs.statSync(path.join(ROOT, repoPath)).isDirectory();
  return `${REPO}/${isDir ? 'tree' : 'blob'}/${BRANCH}/${repoPath.split('/').map(encodeURIComponent).join('/')}${frag ? '#' + frag : ''}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Markdown and code

interface MdCtx { src: string; whole: boolean; slugs: Map<string, number>; toc: { depth: number; id: string; html: string }[] }
let md: MdCtx = { src: 'REFERENCE.md', whole: false, slugs: new Map(), toc: [] };
const newCtx = (src: string, whole: boolean): MdCtx => ({ src, whole, slugs: new Map(), toc: [] });

/** GitHub-style heading slug. */
const slugify = (text: string) => text.toLowerCase().trim().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');
function uniqueSlug(text: string, slugs: Map<string, number>): string {
  const base = slugify(text) || 'section';
  const n = slugs.get(base) ?? 0;
  slugs.set(base, n + 1);
  return n ? `${base}-${n}` : base;
}

/** A Markdown link or image target from the current source file, as the URL to use on the current page. */
function mapLink(href: string, image: boolean): string {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return href;
  if (href.startsWith('#')) return md.whole ? href : repoUrl(md.src, href.slice(1));
  const hash = href.indexOf('#');
  const p = hash < 0 ? href : href.slice(0, hash), frag = hash < 0 ? '' : href.slice(hash + 1);
  const repoPath = path.posix.normalize(path.posix.join(path.posix.dirname(md.src), decodeURI(p))).replace(/\/+$/, '');
  const target = siteTarget(repoPath, frag);
  if (target) return url(target);
  if (!exists(repoPath)) console.warn(`warning: ${md.src} links to ${href}, which is not in the repository`);
  else if (image) return url(useFile(repoPath));
  return repoUrl(repoPath, frag);
}

const WIDTH = 80;
/** JSON on one line with spaces after colons and commas. */
function flatJson(v: any): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(flatJson).join(', ') + ']';
  const entries = Object.entries(v).filter(([, x]) => x !== undefined);
  return entries.length ? '{ ' + entries.map(([k, x]) => `${JSON.stringify(k)}: ${flatJson(x)}`).join(', ') + ' }' : '{}';
}
/** JSON with short arrays and objects kept on one line (examples read better than JSON.stringify(v, null, 2)). */
function fmtJson(v: any, indent = '', used = indent.length): string {
  const flat = flatJson(v);
  if (v === null || typeof v !== 'object' || used + flat.length <= WIDTH) return flat;
  const inner = indent + '  ';
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    if (v.every((x) => x === null || typeof x !== 'object')) {
      const lines: string[] = [];
      let line = '';
      for (const s of v.map(flatJson)) {
        const next = line ? `${line}, ${s}` : s;
        if (line && inner.length + next.length + 1 > WIDTH) { lines.push(line); line = s; } else line = next;
      }
      lines.push(line);
      return '[\n' + lines.map((l) => inner + l).join(',\n') + '\n' + indent + ']';
    }
    return '[\n' + v.map((x) => inner + fmtJson(x, inner)).join(',\n') + '\n' + indent + ']';
  }
  const entries = Object.entries(v).filter(([, x]) => x !== undefined);
  if (!entries.length) return '{}';
  return '{\n' + entries.map(([k, x]) => {
    const key = JSON.stringify(k) + ': ';
    return inner + key + fmtJson(x, inner, inner.length + key.length);
  }).join(',\n') + '\n' + indent + '}';
}

function highlightJson(src: string): string {
  let out = '', last = 0;
  for (const m of src.matchAll(/("(?:[^"\\\n]|\\.)*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g)) {
    out += esc(src.slice(last, m.index));
    if (m[1]) out += m[2] ? `<span class="hl-k">${esc(m[1])}</span>${m[2]}` : `<span class="hl-s">${esc(m[1])}</span>`;
    else if (m[3]) out += `<span class="hl-n">${m[3]}</span>`;
    else out += `<span class="hl-l">${m[4]}</span>`;
    last = m.index! + m[0].length;
  }
  return out + esc(src.slice(last));
}

const highlightShell = (src: string) => src.split('\n').map((line) => {
  const m = /(^|\s)(#(?:\s.*)?)$/.exec(line);
  return m ? esc(line.slice(0, m.index + m[1].length)) + `<span class="hl-c">${esc(m[2])}</span>` : esc(line);
}).join('\n');

function codeBlock(text: string, lang = ''): string {
  const l = lang.split(/\s/)[0].toLowerCase();
  const body = l === 'json' ? highlightJson(text) : ['bash', 'sh', 'shell', 'console'].includes(l) ? highlightShell(text) : esc(text);
  return `<pre${l ? ` class="lang-${esc(l)}"` : ''}><code>${body}</code></pre>\n`;
}

const marked = new Marked({ gfm: true, async: false });
marked.use({
  renderer: {
    heading({ tokens, depth }: Tokens.Heading) {
      const inner = this.parser.parseInline(tokens);
      const id = uniqueSlug(decodeEntities(this.parser.parseInline(tokens, this.parser.textRenderer)), md.slugs);
      if (depth === 2 || depth === 3) md.toc.push({ depth, id, html: inner });
      return `<h${depth} id="${esc(id)}">${inner}<a class="anchor" href="#${esc(id)}" aria-label="Link to this section">#</a></h${depth}>\n`;
    },
    // raw HTML in Markdown is shown as text: NodeDef texts say "image:<name>", and no page needs inline HTML
    html({ text }: Tokens.HTML | Tokens.Tag) { return text.trim().startsWith('<!--') ? '' : esc(text); },
    code({ text, lang }: Tokens.Code) { return codeBlock(text, lang ?? ''); },
    table(token: Tokens.Table) { return `<div class="table-wrap">${Renderer.prototype.table.call(this, token)}</div>\n`; },
    image({ href, text }: Tokens.Image) { return `<img src="${esc(href)}" alt="${esc(text)}" loading="lazy" decoding="async">`; },
  },
});

/** Render Markdown tokens from a repository file on the current page (links and images mapped to the site). */
function renderTokens(tokens: Token[], ctx: MdCtx): string {
  const prev = md;
  md = ctx;
  try {
    marked.walkTokens(tokens, (t) => {
      if (t.type === 'link' || t.type === 'image') (t as Tokens.Link).href = mapLink((t as Tokens.Link).href, t.type === 'image');
    });
    return marked.parser(tokens);
  } finally { md = prev; }
}
const inline = (text: string) => marked.parseInline(text, { async: false });
const block = (text: string) => marked.parse(text, { async: false });
/** Plain text of a Markdown snippet (for meta descriptions). */
const plain = (text: string) => decodeEntities(inline(text).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
const clip = (s: string, n = 160) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(' ', n - 1)).replace(/[,;:(]$/, '') + '…');

// ---------------------------------------------------------------------------------------------------------------------
// layout

const BENCH_URL = SITE_URL + '/bench/';
const LIBRARY = SITE_URL + '/library/';
const LIGHTHOUSE = LIBRARY + 'lighthouse/86c4c1110f35f3c0df8968bd/';
const NAV = [
  { key: 'library', label: 'Library', to: LIBRARY },
  { key: 'compare', label: 'Bench', to: BENCH_URL },
  { key: 'docs', label: 'Docs', to: 'docs/index.html' },
];
const DOC_NAV = [
  { key: 'docs', label: 'Get started', to: 'docs/index.html' },
  { key: 'nodes', label: 'Node reference', to: 'nodes/index.html' },
  { key: 'packages', label: 'Built-in generators', to: 'packages/index.html' },
  { key: 'examples', label: 'Code examples', to: 'examples/index.html' },
  ...(releases.length ? [{ key: 'releases', label: 'Release notes', to: releases[0].out }] : []),
];

const heroExamples = HERO.flatMap((name) => {
  const e = examples.find((x) => x.name === name && x.render && x.card);
  if (!e) console.warn(`warning: hero example ${name} has no graph, render or card that fits; left out of the home page`);
  return e?.card ? [{ name, title: e.card.title, caption: plain(e.card.request) }] : [];
});
if (!heroExamples.length) throw new Error('gen-site: none of the hero examples exists');
const OG_IMAGE = 'scripts/site/img/share.png';

function supportLink(label = 'Support TopoTopo', button = false) {
  const badge = button ? `${paper('support')}<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 21 3.4 12.6C-2 6.4 5.2-1.6 12 5.1 18.8-1.6 26 6.4 20.6 12.6Z"/></svg>` : '';
  return `<a data-support href="${u('support/index.html')}"${button ? ' class="paper-button support-link" aria-label="Support TopoTopo"' : ''}>${badge}${label}</a>`;
}

function afterDownload(message: string) {
  return `<p class="after-download" data-thanks role="status" hidden>${message} <span>${supportLink()}</span></p>`;
}

function homeFooter(): string {
  return `<footer class="site-footer home-footer"><div class="wrap">
<div class="fgrid">
<div><h3>New packs in your inbox</h3><p>Free assets and release notes, about once a month.</p><p><a class="button primary" href="${esc(NEWS_PAGE)}">Get TopoTopo news</a></p></div>
<div><h3>Community</h3><div class="community">${communityLinks()}</div><p>Ask a question, share a build or watch a model take shape.</p></div>
<div><h3>Open source</h3><p><a data-stars href="${esc(REPO)}">Star on GitHub</a></p><p>${supportLink()}</p><p>Engine · ${esc(pkg.license ?? 'Apache-2.0')}</p><p><a href="${u('asset-license/index.html')}">Asset licence · CC0</a></p></div>
</div>
<p>TopoTopo is made by MB FAXCORP.</p>
</div></footer>`;
}

function layout(p: Page, body: string): string {
  const showcase = p.out === 'try/index.html';
  const riverCard = showcase || p.out === 'index.html';
  const card = riverCard ? useFile('scripts/site/try/share.jpg', 'try/share.jpg') : useFile(OG_IMAGE, 'img/share.png');
  const title = p.out === 'index.html' ? p.title : `${p.title} · TopoTopo`;
  const canonical = `${SITE_URL}/${p.out.replace(/(^|\/)index\.html$/, '$1')}`;
  const current = (n: { key: string; to: string }) => (n.to === p.out ? ' aria-current="page"' : p.nav === n.key ? ' aria-current="true"' : '');
  const docs = DOC_NAV.some(n => p.nav === n.key);
  const nav = NAV.map((n) => `<li><a href="${u(n.to)}"${docs && n.key === 'docs' ? ' aria-current="true"' : current(n)}>${n.label}</a></li>`).join('');
  const docNav = docs ? `<nav class="doc-nav" aria-label="Documentation">${DOC_NAV.map(n => `<a href="${u(n.to)}"${current(n)}>${n.label}</a>`).join('')}</nav>` : '';
  const sha = COMMIT ? `<a href="${esc(`${REPO}/commit/${COMMIT}`)}">${esc(COMMIT.slice(0, 7))}</a>` : 'the repository';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(title)}</title>
<meta name="description" content="${esc(p.description)}">
${p.abs ? '' : `<link rel="canonical" href="${esc(canonical)}">
<meta property="og:url" content="${esc(canonical)}">
`}<meta property="og:type" content="website">
<meta property="og:site_name" content="TopoTopo">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:image" content="${esc(`${SITE_URL}/${card}`)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="TopoTopo · ${riverCard ? 'A river valley cut into sixteen terrain tiles.' : 'A miniature corner shop with a striped awning and a bicycle.'}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${u('favicon.svg')}" type="image/svg+xml">
<link rel="preload" href="${u(useFile('src/viewer/app/Outfit.woff2','Outfit.woff2'))}" as="font" type="font/woff2" crossorigin>
<link rel="license" href="${u(useFile('src/viewer/app/Outfit-OFL.txt','Outfit-OFL.txt'))}">
<link rel="stylesheet" href="${u(useFile('scripts/site/style.css', 'style.css'))}">
${showcase ? `<link rel="stylesheet" href="${u(useFile('scripts/site/try/preview.css', 'try/preview.css'))}">
<link rel="license" href="${u(useFile('node_modules/three/LICENSE', 'try/Three-LICENSE.txt'))}">
<script type="importmap">${JSON.stringify({ imports: {
    three: SITE_URL + '/three/build/three.module.js',
    'three/addons/loaders/GLTFLoader.js': SITE_URL + '/three/examples/jsm/loaders/GLTFLoader.js',
    'three/addons/controls/OrbitControls.js': './' + u(useFile('node_modules/three/examples/jsm/controls/OrbitControls.js', 'try/OrbitControls.js')),
    'sample-viewer': './' + u(useFile('scripts/site/try/viewer.js', 'try/viewer.js')),
  } })}</script>
<script defer src="${u(useFile('scripts/site/try/preview.js', 'try/preview.js'))}"></script>` : ''}
<link rel="stylesheet" href="${u(useFile('scripts/site/paper-button.css','paper-button.css'))}">
<script type="module" src="${u(useFile('scripts/site/paper-button.js','paper-button.js'))}"></script>
<script type="module" src="${u(useFile('scripts/site/support.js','support.js'))}"></script>
${CF_BEACON_TOKEN ? `<script>
if (location.origin === 'https://topotopo.dev') {
  const beacon = document.createElement('script');
  beacon.dataset.cfBeacon = JSON.stringify({ token: ${JSON.stringify(CF_BEACON_TOKEN)} });
  beacon.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  document.head.appendChild(beacon);
}
</script>
` : ''}</head>
<body class="${p.nav==='home' ? 'home' : 'reference'}">
<a class="skip" href="#main">Skip to content</a>
<header class="site-header"><div class="wrap">
<a class="brand" href="${u('index.html')}"><img src="${u('favicon.svg')}" alt="" width="26" height="26">TopoTopo</a>
<nav class="site-nav" aria-label="Main"><ul>${nav}</ul><div class="community">${communityLinks()}</div></nav>
<div class="site-actions">${supportLink('Support', true)}
<a class="get-app" href="${u('get/index.html')}" aria-label="Get TopoTopo"${p.nav === 'get' ? ' aria-current="page"' : ''}>Get<span> TopoTopo</span> ↗</a></div>
</div></header>
<main id="main" class="wrap">
${docNav}
${body.trim()}
</main>
${p.out === 'index.html' || showcase ? homeFooter() : `<footer class="site-footer"><div class="wrap">
<form class="news" action="${NEWS_FORM}" method="post">
<label for="news-email">Get news about releases and new packs, about once a month.</label>
<span><input id="news-email" name="email_address" type="email" required placeholder="you@example.com" autocomplete="email"><button class="button primary" type="submit">Subscribe</button></span>
</form>
<p class="follow">${SOCIAL.map((s) => `<a href="${esc(s.href)}">${s.label}</a>`).join(' · ')}</p>
<p><a href="${u('asset-license/index.html')}">Asset licence · CC0</a> · TopoTopo is open source under the ${esc(pkg.license ?? 'Apache-2.0')} licence. <a href="${esc(REPO)}">Source on GitHub</a> · ${supportLink()}${CONTACT ? ` · <a href="mailto:${esc(CONTACT)}">${esc(CONTACT)}</a>` : ''}</p>
<p>Site revision · ${sha}</p>
</div></footer>`}
</body>
</html>
`;
}

function page(p: Page, body: () => string): void {
  cur = p;
  p.html = layout(p, body());
  pages.push(p);
}

// ---------------------------------------------------------------------------------------------------------------------
// home

const reference = marked.lexer(read('REFERENCE.md'));
const isHeading = (t: Token, text?: string | RegExp): t is Tokens.Heading =>
  t.type === 'heading' && (text === undefined || (typeof text === 'string' ? (t as Tokens.Heading).text.trim() === text : text.test((t as Tokens.Heading).text)));
/** The tokens under a reference heading, up to the next heading of the same or a higher level. */
function section(tokens: Token[], title: string | RegExp): Token[] {
  const i = tokens.findIndex((t) => isHeading(t, title));
  if (i < 0) return [];
  const depth = (tokens[i] as Tokens.Heading).depth;
  let j = i + 1;
  while (j < tokens.length && !(isHeading(tokens[j]) && (tokens[j] as Tokens.Heading).depth <= depth)) j++;
  return tokens.slice(i + 1, j);
}
const findCode = (tokens: Token[], test: RegExp, lang?: string) =>
  tokens.find((t) => t.type === 'code' && (!lang || (t as Tokens.Code).lang === lang) && test.test((t as Tokens.Code).text)) as Tokens.Code | undefined;

const builtinJson = findCode(section(reference, "TopoTopo's own packages"), /"type"/, 'json');

// ---------------------------------------------------------------------------------------------------------------------
// the front page

const HOME_DESCRIPTION = 'Give a 3D model its own controls with a coding agent, then edit it offline. Try a river, a sofa or a railway bridge and browse 1,700+ free models.';

function showcase() {
  const modules = [
    'build/three.module.js','build/three.core.js','examples/jsm/loaders/GLTFLoader.js',
    'examples/jsm/libs/meshopt_decoder.module.js','examples/jsm/utils/BufferGeometryUtils.js',
    'examples/jsm/utils/SkeletonUtils.js','examples/jsm/environments/RoomEnvironment.js',
  ];
  const preload = modules.map(file => `<link rel="modulepreload" href="${u(useFile('node_modules/three/'+file, 'three/'+file))}">`).join('\n');
  // Three extra material variants are downloaded only when selected.
  const alternateFiles = ['Teal','Brass','Iron'].flatMap(shade => ['glb','topo'].map(ext => {
    const file = 'img/lighthouse-' + shade + '.' + ext;
    return `<a data-shade="${shade}" data-format="${ext}" href="${u(useFile('scripts/site/' + file, file))}">${shade} .${ext}</a>`;
  })).join('');
  return `<figure class="showcase">
  <template class="alternates">${alternateFiles}</template>
  <div class="orbit">${homeImg('lighthouse.png','A red and white lighthouse on a rocky islet.')}</div>
  <div class="excerpt"><pre aria-label="Tower stripe code from the lighthouse project"><code><span class="comment">// Tower stripes</span>
<span class="kw">for</span> (<span class="kw">let</span> i = <span class="num">0</span>; i &lt; <span class="num">5</span>; i++) {
  <span class="kw">let</span> y = <span class="num">3</span> + i * <span class="num">3.6</span>;
  <span class="fn">spin</span>(i % <span class="num">2</span> ? <button type="button" class="ink" disabled aria-label="Scarlet stripes">'Scarlet'</button> : <span class="str">'Lime'</span>, [
    [y, <span class="fn">R</span>(y)],
    [y + <span class="num">3.6</span>, <span class="fn">R</span>(y + <span class="num">3.6</span>)]
  ])
}</code></pre>
<button class="ready-text" type="button"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-14-4M4 13a8 8 0 0 0 14 4"/></svg><span>Change color</span></button><span class="result-msg" role="status"></span></div>
  <figcaption><span class="drag-hint">Lighthouse</span>
  <a data-project href="${LIGHTHOUSE}">Edit lighthouse →</a>
  <a data-mesh href="${u(useFile('scripts/site/img/lighthouse.glb','img/lighthouse.glb'))}" download="lighthouse.glb">Download .glb ↓</a></figcaption>
  </figure>
  <script type="importmap">{"imports":{"three":"./three/build/three.module.js"}}</script>
  <link rel="license" href="${u(useFile('node_modules/three/LICENSE','three-LICENSE.txt'))}">
  <link rel="license" href="${u(useFile('node_modules/meshoptimizer/LICENSE.md','meshoptimizer-LICENSE.txt'))}">
  <template id="lighthouse-viewer">
  ${preload}
  <script type="module" src="${u(useFile('scripts/site/showcase.js','showcase.js'))}"></script>
  </template>
  <script type="module" src="${u(useFile('scripts/site/home.js','home.js'))}"></script>`;
}

function riverPreview() {
  const { control, steps, initial } = settings.river;
  const sample = steps[initial], n = steps.length;
  return `<figure class="river" data-downloads>
<div class="river-photo"><img alt="A river winding through a mountain valley with trees along the banks." width="${1020 * n}" height="680" fetchpriority="high"
  src="${u(useFile('scripts/site/try/river.webp','try/river.webp'))}" style="width:${100 * n}%;transform:translateX(-${100 * initial / n}%)">
<span>Ridgewater &nbsp;·&nbsp; 4 km valley</span></div>
<figcaption>
<div class="river-control" hidden>
  <label for="river-width">${control}</label><output for="river-width">${sample.value}</output>
  <small>${n} saved settings</small>
  <input id="river-width" type="range" min="0" max="${n - 1}" value="${initial}" data-steps="${esc(JSON.stringify(steps))}" aria-valuetext="${sample.value}">
</div>
<div class="river-files"><a href="${u('try/index.html#river')}" data-explore>3D view &amp; GLB →</a>
<a href="${u('try/' + sample.file + '.topo')}" download>Download project ↓</a></div>
${afterDownload(`Open the .topo file in <a href="${u('get/index.html')}">TopoTopo for Windows</a>.`)}
</figcaption></figure>`;
}

/** Native thumbnails from the same editable projects the cards open in the Library. */
const FEATURED = [
  { id: 'corner-shop', title: 'Corner shop', caption: 'Unroll the awning and stock the stand.' },
  { id: 'instant-camera', title: 'Instant camera', caption: 'Extend the lens and slide out a print.' },
  { id: 'orchard-tree', title: 'Orchard tree', caption: 'Grow a wider canopy or change the crop.' },
  { id: 'bookcase', title: 'Bookcase', caption: 'Fill the shelves a little or a lot.' },
  { id: 'workshop', title: 'Pocket workshop', caption: 'Choose the tools and switch on the lamps.' },
  { id: 'reading-room', title: 'Reading room', caption: 'Set the light and arrange the furniture.' },
];

/** The bench: the same request given to several agents, their results side by side. It is on the front page only when
 * docs/bench/results.json exists:
 *   { "request": "...", "agents": ["Claude Code", "Codex"], "efforts": ["low effort", "high effort"], "link": "https://...",
 *     "results": [{ "agent": "Claude Code", "effort": "low effort", "references": true, "image": "docs/bench/<file>.jpg", "alt": "..." }, ...] }
 * `references` says whether the agent had reference images; when both kinds exist a switch picks one. `link` (optional)
 * is the full comparison. */
interface BenchResult { agent: string; effort: string; references: boolean; image: string; alt: string }
interface BenchData { request: string; agents: string[]; efforts: string[]; link?: string; results: BenchResult[] }
const BENCH_FILE = 'docs/bench/results.json';
const bench: BenchData | null = exists(BENCH_FILE) ? JSON.parse(read(BENCH_FILE)) : null;

function benchSection(b: BenchData): string {
  const modes = [true, false].filter((m) => b.results.some((r) => r.references === m));
  const grid = (m: boolean) => `<div class="bgrid" data-references="${m}"${m === modes[0] ? '' : ' hidden'} style="--agents:${b.agents.length}">
<div></div>${b.agents.map((a) => `<div class="head">${esc(a)}</div>`).join('')}
${b.efforts.map((e) => `<div class="rowlabel">${esc(e)}</div>${b.agents.map((a) => {
  const r = b.results.find((x) => x.agent === a && x.effort === e && x.references === m);
  return r ? `<div class="tile">${img(r.image, r.alt)}</div>` : '<div class="tile"></div>';
}).join('')}`).join('\n')}
</div>`;
  const toggle = modes.length > 1 ? `<div class="toggle" role="group" aria-label="Reference images">
<button type="button" aria-pressed="true" data-references="true">with reference images</button><button type="button" aria-pressed="false" data-references="false">without</button>
</div>` : '';
  return `<section id="bench">
<p class="eyebrow">Bench</p>
<h2>Same request, different agents</h2>
<p class="section-sub">We give each agent the same task and show what comes back, side by side.</p>
<div class="bench">
<div class="bench-top"><strong>Request: <span>${esc(b.request)}</span></strong>${toggle}</div>
${modes.map(grid).join('\n')}
${b.link ? `<p class="more"><a href="${esc(b.link)}">See the full comparison</a></p>` : ''}
</div>
${modes.length > 1 ? `<script>
document.querySelectorAll('.bench .toggle button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.bench .toggle button').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
  document.querySelectorAll('.bench .bgrid').forEach((g) => { g.hidden = g.dataset.references !== b.dataset.references; });
}));
</script>` : ''}
</section>`;
}

page({
  out: 'index.html',
  title: 'TopoTopo · Free, open-source procedural 3D',
  nav: 'home',
  description: HOME_DESCRIPTION,
}, () => {
  const cards = FEATURED.map(({ id, title, caption }) => `<a class="asset-card" href="${LIBRARY}${id}/">
<span class="asset-thumb">${homeImg(id+'.png', '', { lazy: true })}</span>
<strong>${esc(title)} <span aria-hidden="true">→</span></strong>
<span>${esc(caption)}</span></a>`).join('\n');
  return `<div class="hero">
<div class="intro">
<p class="kind">Free, open-source procedural 3D</p>
<h1>Widen the river.<br><em>Keep the bends.</em></h1>
<p class="sub">With TopoTopo, a coding agent builds a 3D model and the controls you ask for. Then you can edit it offline, without another prompt.</p>
<div class="hero-actions"><a class="primary paper-button" href="${u('get/index.html')}">${paperLinkContent('Get TopoTopo free')}</a>
<a href="${LIBRARY}">Browse 1,700+ models →</a></div>
<p class="fine">Windows · No AI account needed to edit this project</p>
<a class="film-jump" href="#floor-86">▶ &nbsp;Watch Floor 86 · 55s</a>
</div>
${riverPreview()}
</div>
<div class="river-next">
<p>We asked Codex for a river width slider. The banks and trees move together.</p>
<a href="${u('try/index.html')}">Try the river, sofa and bridge →</a>
</div>
<section class="film" id="floor-86" aria-labelledby="film-title">
<div class="film-media">
<div class="film-player">
<iframe src="https://www.youtube-nocookie.com/embed/9Lrp1OKUkwc?playsinline=1&amp;rel=0"
  title="Floor 86 · From a garden radio to a skyscraper in TopoTopo" loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; web-share" allowfullscreen></iframe>
</div>
<template id="site-film">
<video playsinline preload="none" controls poster="${u(useFile('scripts/site/img/floor-86.jpg', 'img/floor-86.jpg'))}"
  aria-label="Floor 86, a 55-second TopoTopo film with music" src="${SITE_URL}/films/floor-86.mp4">
  <track kind="captions" label="English" srclang="en" src="${u(useFile('scripts/site/floor-86.vtt','floor-86.vtt'))}">
  <a href="${SITE_URL}/films/floor-86.mp4">Watch Floor 86</a>
</video>
</template>
<button type="button" class="film-switch" hidden>Watch without YouTube</button>
<noscript><a class="film-switch" href="${SITE_URL}/films/floor-86.mp4">Watch without YouTube</a></noscript>
</div>
<div class="film-info">
<p class="film-label">Floor 86 <span>· 55s</span></p>
<h2 id="film-title">From props to skylines.</h2>
<p>Roll the orange tree into the sun. Explore 25 editable projects from the film.</p>
<a class="primary paper-button" href="${LIBRARY}floor-86-roof-garden/">${paperLinkContent('Edit the greenhouse')}</a>
</div>
</section>
<script type="module" src="${u(useFile('scripts/site/film.js','film.js'))}"></script>
<section class="lighthouse-demo">
<div><h2>Change the lighthouse stripes.</h2><p>Pick a colour in the code and rotate the model. Open the project in TopoTopo to change the railing, windows and rocks.</p>
<a class="button" href="${BENCH_URL}lighthouse/">Compare builds on Bench →</a></div>
${showcase()}
</section>
<section id="examples">
<div class="section-title"><h2>Made with TopoTopo</h2><a href="${LIBRARY}">Browse the Library →</a></div>
<p class="section-sub">Explore over 1,700 free 3D models and <a href="${SITE_URL}/materials/">92 procedural materials</a>. Download a mesh or edit the project in TopoTopo.</p>
<div class="asset-grid">${cards}</div>
</section>
<section id="how">
<h2>Your first editable project</h2>
<div class="steps">
<article class="step"><span>01</span><h3>Pick a model</h3><p>Install <a href="${u('get/index.html')}">TopoTopo for Windows</a>. Choose a project in the Library and click <strong>Open in TopoTopo</strong>.</p></article>
<article class="step"><span>02</span><h3>Make it yours</h3><p>Move a slider, save your version and export the mesh. Existing controls work offline.</p></article>
<article class="step"><span>03</span><h3>Add a control</h3><p>For something custom, <a href="${u('docs/index.html#agent')}">connect Claude Code or Codex</a> with your own account. Ask for the change you want.</p></article>
</div>
<a class="button" href="${u('docs/index.html')}">Get started →</a>
</section>
<div class="back-project"><p><strong>TopoTopo is free.</strong> Contributions help improve the editor and add free projects to the Library.</p>${supportLink()}</div>
${bench ? benchSection(bench) : ''}`;
});

page({
  out: 'asset-license/index.html',
  title: 'Asset licence',
  nav: '',
  description: 'Use TopoTopo Library models and materials for free, including in commercial projects. No credit required for CC0 assets.',
}, () => `<article class="first-steps asset-licence">
<h1>Asset licence</h1>
<p class="lead">Use our models and materials for free, including in commercial projects. No credit required.</p>
<p>You can edit them, ship them in a game or film, or sell them as standalone files or part of an asset pack.</p>
<h2>What CC0 covers</h2>
<p>MB FAXCORP dedicates its rights in the original <a href="${LIBRARY}">Library models</a>, editable .topo projects, .glb exports, <a href="${SITE_URL}/materials/">procedural materials</a> and texture maps to the public domain under <a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0 Universal</a>, to the extent allowed by law.</p>
<h2>What keeps its own terms</h2>
<p>Third-party files keep their own licences. The Corner shop and Shop sign projects include a font under the <a href="https://openfontlicense.org/open-font-license-official-text/">SIL Open Font License</a>. Keep its copyright notice and licence with the font if you redistribute it.</p>
<p>The <a href="${esc(REPO)}/blob/main/LICENSE">TopoTopo engine uses Apache 2.0</a>. The asset dedication excludes branding, trademarks, videos and music. It grants no rights belonging to others.</p>
<p><a href="${LIBRARY}">Browse models</a> · <a href="${SITE_URL}/materials/">Browse materials</a></p>
</article>`);

// Each capture, project and GLB use the same setting. Only the small image
// strip is loaded during preview. Downloading a mesh is always opt-in.
page({
  out: 'try/index.html',
  title: 'Try three editable 3D projects',
  description: 'Change a river, a modular sofa or a railway bridge. Download the matching 3D model and editable TopoTopo project for free.',
  nav: '',
}, () => {
  const riverRequest = 'Add a river width slider. Keep the same bends, widen the valley floor with the river and keep the trees on dry ground.';
  const demos = [
    {
      id: 'river', tab: 'River valley', name: 'Ridgewater', context: '4 km valley · 9 project controls',
      alt: 'A river winding through a mountain valley with trees along the banks.',
      detail: 'Codex added the river width slider. It moves the banks and trees while keeping the bends in place.',
      size: '6.5 KB',
      note: `<a href="${esc(REPO)}/blob/main/LICENSE">Apache 2.0</a>`,
      request: '',
      compare: '<a href="#valley">Try the original snow line control →</a>',
    },
    {
      id: 'sofa', tab: 'Modular sofa', name: 'Cove', context: 'Furniture · 11 project controls',
      alt: 'A terracotta sofa with tufted backs, wooden feet and loose cushions.',
      detail: 'Each seat adds its own frame, feet and cushions. The project also lets you change the fabric or add a chaise.',
      size: '11 KB',
      note: `<a href="${u('asset-license/index.html')}">CC0</a> · <a href="${LIBRARY}modular-sofa/">View in the Library</a>`,
      request: 'Add a slider for leg height. Keep the feet on the floor and move the seat and backrest up together.',
    },
    {
      id: 'rail', tab: 'Railway bridge', name: 'Porto Sole', context: 'Railway · Bridge only',
      alt: 'A railway viaduct around a lighthouse, with a sailboat in the harbour.',
      detail: 'The piers move along the curve as the arch count changes. The harbour and trains come with the separate Godot scene.',
      size: '4.3 KB',
      note: `<a href="${esc(REPO)}/blob/main/LICENSE">Apache 2.0</a>`,
      scene: `<div class="try-scene"><a href="${esc(PORTO_SOLE)}">Get the full Godot scene ↓</a>
<p>Godot 4.7 · 1.3 MB ZIP · <a href="${u('get/index.html#porto-sole')}">Setup</a></p>
<p>Opens with five arches and two tracks. The add-on is included.</p></div>`,
      request: 'Add a railing height control to the viaduct. Keep the posts upright all the way around the bend.',
    },
    {
      id: 'valley', tab: '', name: 'Ridgewater', context: '4 km valley · 8 project controls',
      alt: 'A river winds from snowy peaks through pine trees across a square section of terrain.',
      detail: 'Bring the snow down to the foothills. The full project also lets you thin the forest or split the valley into 16 tiles.',
      size: '6.2 KB',
      note: `<a href="${esc(REPO)}/blob/main/LICENSE">Apache 2.0</a>`,
      request: riverRequest,
      compare: '<a href="#river">Try the slider Codex added →</a>',
    },
  ] as const;
  const terrainMaterial = u(useFile('scripts/site/try/Ridgewater.tres', 'try/Ridgewater.tres'));
  return `<div class="try-models">
<header><h1>Try the controls</h1>
<p>Preview saved settings. Download the matching mesh or edit the project in <a href="${u('get/index.html')}">TopoTopo for Windows</a>.</p></header>
<nav aria-label="Sample projects">${demos.filter(d => d.tab).map(d => `<a href="#${d.id}">${d.tab}</a>`).join('')}</nav>
${demos.map((d, i) => {
    const { control, steps, initial } = settings[d.id];
    const n = steps.length;
    const sample = steps[initial];
    const project = sample.file + '.topo';
    const base = SITE_URL + '/try/';
    return `<section class="try-project" id="${d.id}" aria-labelledby="${d.id}-name">
<div class="try-media">
<div class="try-photo"><img alt="${d.alt}" width="${1020 * n}" height="680" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} src="${u(useFile(`scripts/site/try/${d.id}.webp`, `try/${d.id}.webp`))}" style="width:${100 * n}%;transform:translateX(-${100 * initial / n}%)">
<button type="button" class="try-open" aria-haspopup="dialog" hidden>
<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 22 7.5V17L12 22 2 17V7.5L12 2ZM2 7.5l10 5 10-5m-10 5V22"/></svg>
View in 3D</button></div>
<div class="try-adjust" hidden>
<label for="${d.id}-input">${control}</label><output for="${d.id}-input">${sample.value}</output>
<input id="${d.id}-input" type="range" min="0" max="${n - 1}" value="${initial}" data-steps="${esc(JSON.stringify(steps))}" aria-valuetext="${sample.value}">
</div></div>
<div class="try-details" data-downloads>
<p class="try-kind">${d.context}</p><h2 id="${d.id}-name">${d.name}</h2>
<p>${d.detail}</p>
<div class="try-files">
<div><a class="paper-button primary" href="${base}${sample.file}.glb" download>${paperLinkContent('Download GLB')}</a>
<small>3D model · <span data-size>${sample.mb} MB</span></small></div>
<div><a class="try-source" href="${localProjects.has(project) ? u('try/' + project) : base + project}" download>Editable .topo ↓</a>
<small>Project · ${d.size}</small></div>
</div>
<p class="try-note">Free · ${d.note}</p>
${afterDownload('Keep the .topo file to edit the project later.')}
${'scene' in d ? d.scene : ''}
<div class="try-ask">${d.request ? `<h3>Want a different control?</h3>
<p><a href="${u('docs/index.html#agent')}">Connect your coding agent</a> and try this request.</p>
<blockquote>${d.request}</blockquote>` : `<h3>Our request to Codex</h3>
<blockquote>${riverRequest}</blockquote>
<p>The saved project works offline. Moving the slider takes no further AI calls.</p>`}
${'compare' in d ? `<p class="try-another">${d.compare}</p>` : ''}
${d.id === 'valley' || d.id === 'river' ? `<details class="try-import">
<summary>Taking the valley into Godot?</summary>
<p>If the GLB looks white, save <a href="${terrainMaterial}" download>Ridgewater.tres</a> in your Godot project. Drag it onto the terrain in the 3D view to show the vertex colours.</p>
<p>Or use your own material with <strong>Vertex Color → Use As Albedo</strong> enabled.</p>
</details>` : ''}
</div></div>
</section>`;
  }).join('')}
<dialog class="try-inspect" aria-labelledby="try-caption">
<div class="try-heading"><h2 id="try-caption"></h2><button type="button" data-close autofocus>Close ×</button></div>
<div class="try-stage"><p role="status"></p></div>
<div class="try-tools"><button type="button" data-reset disabled>Reset view</button>
<button type="button" data-wire disabled aria-pressed="false">Wireframe</button><a download>Download GLB</a></div>
</dialog>
<div class="try-end"><strong>More free projects</strong>
<a href="${LIBRARY}">Browse the Library →</a><a href="${SITE_URL}/materials/">Explore materials →</a></div>
</div>`;
});

page({
  out: 'support/index.html',
  title: 'Support TopoTopo',
  nav: 'support',
  description: 'Help maintain the free editor and add more editable 3D projects to the Library. Give once or sponsor monthly.',
}, () => `<article class="giving support-page">
<h1>Support TopoTopo</h1>
<div data-choices>
<p>TopoTopo is free. Your support helps the maintainer, @faxlab, improve the editor and add free Library projects.</p>
<p><strong>Give once</strong> · Choose your amount</p>
<div class="support">
<a class="primary" href="https://www.paypal.com/ncp/payment/MB6L68XVXT7A8">PayPal (EUR) ↗</a>
<a class="outline" href="https://github.com/sponsors/faxlab?frequency=one-time">GitHub Sponsors ↗</a>
</div>
<div class="support-more"><a class="text" href="https://github.com/sponsors/faxlab">Sponsor monthly on GitHub ↗</a>
<a class="text" href="https://ko-fi.com/faxcorp">Ko-fi ↗</a></div>
<p>For crypto, choose Support in the <a href="${LIBRARY}">Library</a>.</p>
</div>
</article>`);

page({
  out: 'get/index.html',
  title: 'Get TopoTopo for Windows',
  nav: 'get',
  description: 'Download the free Windows editor. Start with an editable 3D model from the Library or build your own with an AI agent.',
}, () => `<div class="get-intro">
<div data-downloads><h1>Get TopoTopo</h1>
<p class="lead">Open a project, adjust its controls and export a 3D model. Free and open source.</p>
<a class="button primary big" data-installer href="${esc(DOWNLOAD)}">Download for Windows ↓</a>
<p class="fine">Windows x64 · v${WINDOWS_VERSION} · 176 MB</p>
<a href="${esc(REPO)}/releases">All releases on GitHub ↗</a>
${afterDownload(`New here? <a href="${u('docs/index.html')}">Make your first edit</a>.`)}</div>
<a class="download-model" href="${LIBRARY}instant-camera/">${homeImg('instant-camera.png', '', { lazy: false })}<span>Explore the instant camera →</span></a>
</div>
<section class="invitation"><div><h2>Already installed?</h2><p>Download an editable .topo file and open it in TopoTopo. No AI account needed.</p></div>
<a class="button" href="${u('try/index.html')}">Try the river, sofa and bridge →</a></section>
<section class="invitation godot-download" id="godot"><div><h2>TopoTopo for Godot 4.7</h2>
<p>Adjust props in the Inspector and place them along a path. Requires TopoTopo for editing.</p>
<a href="${esc(REPO)}/tree/v${GODOT_VERSION}/integrations/godot/addons/topotopo#install">Installation guide ↗</a></div>
<a class="button" href="${esc(REPO)}/releases/download/v${GODOT_VERSION}/topotopo-godot-${GODOT_VERSION}.zip">Download Godot add-on ↓</a></section>
<section class="godot-project" id="porto-sole">
${homeImg('porto-sole.jpg', 'Two trains cross a curved stone viaduct around a lighthouse in Porto Sole.')}
<div><p class="eyebrow">Godot 4.7 · Sample project</p>
<h2>Porto Sole</h2>
<p>Bend the railway around the lighthouse, widen an arch for the sailboat or add a second track.</p>
<p>Play in Godot. Install TopoTopo to edit the bridge.</p>
<a class="button" href="${esc(PORTO_SOLE)}">Download Porto Sole ↓</a>
<span>ZIP · 1.3 MB · Add-on included</span></div></section>
<div class="after-download"><a href="${u('docs/index.html')}">First steps in the editor →</a><p>Just need a mesh? <a href="${LIBRARY}">Browse the Library</a> and download a .glb on any platform.</p></div>`);

page({
  out: 'docs/index.html',
  title: 'Get started',
  nav: 'docs',
  description: 'Edit your first TopoTopo project, save a copy and export a mesh. Find node documentation, built-in generators, code examples and release notes.',
}, () => `<article class="first-steps">
<h1>Your first project</h1>
<p class="lead">Start with the lighthouse. You can change the railing, the glass and even the rocks without an AI account.</p>
<a class="button primary" href="${LIGHTHOUSE}">View lighthouse in Library →</a>
<ol>
<li><h2>Open a fresh copy</h2>
<p><a href="${u('get/index.html')}">Install TopoTopo for Windows</a>, then choose <strong>Open in TopoTopo</strong> on the model page. Accept the browser prompt. If the editor stays closed, download the <strong>.topo</strong> file and open it from your Downloads folder.</p></li>
<li><h2>Change the railing</h2>
<p>Under <strong>Controls</strong>, move <strong>Gallery post count</strong> from 24 to 16, then 32. Drag the lighthouse to see the railing from the other side.</p></li>
<li><h2>Save your version</h2>
<p>Press <kbd>Ctrl</kbd> + <kbd>S</kbd> to save an unsaved project. Use <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> to keep a separate copy of an existing file.</p></li>
<li><h2>Export the mesh</h2>
<p>Click <strong>Export</strong> at the top, choose <strong>GLB</strong>, then click <strong>Download</strong> for a single file with textures. Keep the <strong>.topo</strong> file to edit later.</p></li>
</ol>
<h2 id="agent">Build with an agent</h2>
<p>Click the project name, then <strong>Connect an agent</strong>. Follow the instructions for Claude Code or Codex. Your agent uses your own account and usage allowance.</p>
<p>Try asking for a wooden door at the base of the lighthouse with a small brass handle.</p>
<h2>Where next?</h2>
<p><a href="${LIBRARY}">Browse editable models</a> or <a href="${BENCH_URL}lighthouse/">compare lighthouse builds</a>. For graph development, explore the <a href="${u('nodes/index.html')}">node reference</a> and <a href="${u('examples/index.html')}">code examples</a>.</p>
</article>`);

function humanize(name: string): string {
  const acronyms = new Set(['csg', 'pcg', 'sdf', 'uv', 'lod', 'rbd', 'mcp']);
  return name.split('_').map((w, i) => (acronyms.has(w) ? w.toUpperCase() : i === 0 ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
}

// ---------------------------------------------------------------------------------------------------------------------
// node reference

function nodesSidebar(current: string | null): string {
  return `<aside class="sidebar"><div>
<h2>Categories</h2>
<ul><li><a href="${u('nodes/index.html')}"${current === null ? ' aria-current="page"' : ''}>All nodes</a></li>
${categories.map((c) => `<li><a href="${u(`nodes/${c}.html`)}"${c === current ? ' aria-current="page"' : ''}>${esc(c)}<span class="count">${byCat.get(c)!.length}</span></a></li>`).join('\n')}</ul>
</div></aside>`;
}

const nodeLink = (t: string) => (catOf.has(t) ? `<a href="${u(`nodes/${catOf.get(t)}.html#${t}`)}">${esc(t)}</a>` : `<span>${esc(t)}</span>`);

function defaultText(pd: ParamDef): string {
  if (pd.type === 'graph') return '<code>{nodes, output}</code>';
  if (pd.default === undefined) return '—';
  const text = JSON.stringify(pd.default);
  return `<code${text.length > 24 ? ' class="wrap"' : ''}>${esc(text)}</code>`;
}

function nodeSection(d: NodeDef): string {
  const id = esc(d.type);
  const out: string[] = [`<section class="node" id="${id}">`,
    `<h2><code>${id}</code>${d.deprecated ? '<span class="badge">deprecated</span>' : ''}<a class="anchor" href="#${id}" aria-label="Link to ${id}">#</a></h2>`];
  if (d.aliases?.length) out.push(`<p class="aliases">aliases: ${d.aliases.map((a) => `<code>${esc(a)}</code>`).join(' ')}</p>`);
  // a package output: what it is and its tags, as its version records them
  const kt = [d.package?.kind ? `kind: <code>${esc(d.package.kind)}</code>` : '', d.package?.tags?.length ? `tags: ${d.package.tags.map((t) => `<code>${esc(t)}</code>`).join(' ')}` : ''].filter(Boolean);
  if (kt.length) out.push(`<p class="kind-tags">${kt.join(' · ')}</p>`);
  if (d.deprecated) out.push(`<p><strong>Deprecated:</strong> ${inline(d.deprecated)}</p>`);
  out.push(`<p class="summary">${inline(d.summary)}</p>`);
  const thumb = thumbOf(d.type);
  if (thumb && exists(thumb)) out.push(`<p>${img(thumb, `${d.type} thumbnail`, { cls: 'thumb' })}</p>`);
  if (d.description) out.push(`<div class="description">${block(d.description)}</div>`);

  out.push('<h3>Inputs</h3>');
  if (!d.inputs.length) out.push('<p>None (generator).</p>');
  else out.push(`<div class="table-wrap"><table><thead><tr><th>#</th><th>name</th><th>description</th></tr></thead><tbody>
${d.inputs.map((inp, i) => `<tr><td>${i}</td><td><code>${esc(inp.name)}</code></td><td class="desc">${inline(inp.desc)}${inp.optional ? ' <span class="tag">(optional)</span>' : ''}${inp.multi ? ' <span class="tag">(any number)</span>' : ''}</td></tr>`).join('\n')}
</tbody></table></div>`);

  out.push('<h3>Parameters</h3>');
  const params = Object.entries(d.params);
  if (!params.length) out.push('<p>None.</p>');
  else out.push(`<div class="table-wrap"><table><thead><tr><th>name</th><th>type</th><th>default</th><th>range</th><th>description</th></tr></thead><tbody>
${params.map(([name, pd]) => {
  const extra: string[] = [];
  if (pd.options?.length) extra.push(`<br><span class="tag">options:</span> ${pd.options.map((o) => `<code>${esc(o)}</code>`).join(' ')}`);
  if (pd.aliases?.length) extra.push(`<br><span class="tag">aliases:</span> ${pd.aliases.map((a) => `<code>${esc(a)}</code>`).join(' ')}`);
  const range = pd.min === undefined && pd.max === undefined ? '' : `${pd.min ?? ''}..${pd.max ?? ''}`;
  const type = pd.type === 'group' && pd.groupClass ? `${pd.type} (${pd.groupClass})` : pd.type;
  return `<tr><td><code>${esc(name)}</code></td><td>${esc(type)}</td><td class="default">${defaultText(pd)}</td><td>${esc(range)}</td>` +
    `<td class="desc">${inline(pd.desc)}${pd.advanced ? ' <span class="tag">(advanced)</span>' : ''}${extra.join('')}</td></tr>`;
}).join('\n')}
</tbody></table></div>`);

  if (d.outputs) out.push(`<p><strong>Writes:</strong> ${inline(d.outputs)}</p>`);
  if (d.example !== undefined) out.push('<h3>Example</h3>', codeBlock(fmtJson(d.example), 'json'));
  const ex = usedIn.get(d.type);
  if (ex?.length) out.push(`<p class="used-in">Used in the example${ex.length > 1 ? 's' : ''} ${ex.map((e) => `<a href="${u(`examples/index.html#${e}`)}">${esc(e)}</a>`).join(', ')}.</p>`);
  out.push('</section>');
  return out.join('\n');
}

page({
  out: 'nodes/index.html',
  title: 'Node reference',
  nav: 'nodes',
  description: `Every TopoTopo node type (${nodeDefs.length}) and output of TopoTopo's own packages (${packageOutputs.length}): summary, inputs, parameters with types, defaults and ranges, and an example graph.`,
}, () => `<div class="with-sidebar">
${nodesSidebar(null)}
<div class="content">
<h1>Node reference</h1>
<p class="intro">${nodeDefs.length} node types in ${nodeCategories.length} categories, plus the ${packageOutputs.length} outputs of TopoTopo's own packages (ready-made graphs used like nodes, by full name).
Node types and parameter names are case- and underscore-insensitive and accept the listed aliases, Houdini names included;
any parameter can also be an <code>"=expr"</code> string evaluated with the graph vars. The same definitions drive
validation, the MCP <code>catalog</code> and <code>help</code> tools, <a href="${esc(repoUrl('docs/nodes.md'))}">docs/nodes.md</a> and these pages.</p>
<p><input class="filter" type="search" id="node-filter" placeholder="Filter by name, alias or summary" aria-label="Filter nodes" autocomplete="off"></p>
${categories.map((c) => `<section class="cat" id="${esc(c)}">
<h2><a href="${u(`nodes/${c}.html`)}">${esc(c)}</a><span class="badge">${byCat.get(c)!.length}</span></h2>
<ul class="cat-list">
${byCat.get(c)!.map((d) => `<li data-k="${esc([d.type, ...(d.aliases ?? []), c, plain(d.summary), d.package?.kind ?? '', ...(d.package?.tags ?? [])].join(' ').toLowerCase())}"><a href="${u(`nodes/${c}.html#${d.type}`)}">${esc(d.type)}</a><span>${inline(d.summary)}</span></li>`).join('\n')}
</ul>
</section>`).join('\n')}
<p id="no-match" hidden>No node matches the filter.</p>
<script>
(() => {
  const input = document.getElementById('node-filter'), none = document.getElementById('no-match');
  const items = [...document.querySelectorAll('.cat-list li')], cats = [...document.querySelectorAll('section.cat')];
  input.addEventListener('input', () => {
    const words = input.value.toLowerCase().split(/\\s+/).filter(Boolean);
    for (const li of items) li.hidden = !words.every((w) => li.dataset.k.includes(w));
    let any = false;
    for (const s of cats) { const shown = !!s.querySelector('li:not([hidden])'); s.hidden = !shown; any ||= shown; }
    none.hidden = any;
  });
})();
</script>
</div>
</div>`);

for (const c of categories) {
  const list = byCat.get(c)!;
  const isPackage = c === 'package';
  page({
    out: `nodes/${c}.html`,
    title: `${c} nodes`,
    nav: 'nodes',
    description: clip(`${list.length} ${isPackage ? 'outputs of TopoTopo\'s own packages' : `TopoTopo ${c} node types`}: ${list.map((d) => d.type).join(', ')}.`, 300),
  }, () => `<div class="with-sidebar">
${nodesSidebar(c)}
<div class="content">
<h1 id="${esc(c)}-nodes">${esc(c)} nodes</h1>
<p class="intro">${isPackage
  ? `${list.length} outputs of TopoTopo's own packages, the packages of its built-in library (see <a href="${u('packages/index.html')}">TopoTopo's own packages</a>), by full name; a built-in package's name alone is its default output, which lines its outputs up. A package's graph names one like any node, and its first use copies the package's version into the package. Their parameters are the outputs' typed vars and their inputs the graphs' <code>input</code> nodes; <code>assets {action: "fork"}</code> copies one's graph into the package's assets to edit.`
  : `${list.length} node type${list.length > 1 ? 's' : ''} in the <code>${esc(c)}</code> category.`}</p>
<ul class="chips">${list.map((d) => `<li><a href="#${esc(d.type)}">${esc(d.type)}</a></li>`).join('')}</ul>
${list.map(nodeSection).join('\n')}
</div>
</div>`);
}

// ---------------------------------------------------------------------------------------------------------------------
// TopoTopo's own packages and the examples

page({
  out: 'packages/index.html',
  title: 'Built-in generators',
  nav: 'packages',
  description: `TopoTopo's own packages: ${builtin.length} packages of ${builtinOutputs.length} ready-made generators (walls, houses, roofs, stairs, rocks, trees, props, roads) used like nodes.`,
}, () => {
  const card = (type: string, name: string, pkg: string) => {
    const d = packageOutputs.find((x) => x.type === type);
    const params = d ? Object.keys(d.params).length : 0;
    const inputs = d?.inputs.map((i) => i.name) ?? [];
    const thumb = `library/${pkg}/thumbs/${name}.png`;
    return `<article class="card output-card" id="${esc(type)}">
<a href="${u(`nodes/package.html#${type}`)}">${exists(thumb) ? img(thumb, `${type} thumbnail`) : ''}</a>
<div class="body"><h3><a href="${u(`nodes/package.html#${type}`)}">${esc(type)}</a></h3>
${d ? `<p>${inline(d.summary)}</p>` : ''}
<p class="meta">${d?.package?.kind ? `${esc(d.package.kind)} · ` : ''}${params} param${params === 1 ? '' : 's'}${inputs.length ? ` · input: ${inputs.map(esc).join(', ')}` : ''}</p>
${d?.package?.tags?.length ? `<p class="meta">tags: ${d.package.tags.map(esc).join(', ')}</p>` : ''}</div>
</article>`;
  };
  return `<h1>Built-in generators</h1>
<p class="intro">${builtinOutputs.length} generators in ${builtin.length} packages ship with TopoTopo and work offline. Select a generator to see its inputs and parameters, or <a href="${LIBRARY}">visit the Library for ready-to-use models</a>.</p>
<details><summary>Use a generator in a graph</summary>
<p>Choose an output by its full name. TopoTopo locks the version on first use and offers updates when available. Run <code>topotopo search --tag street-furniture</code> to find outputs by tag. See the <a href="${u('nodes/package.html')}">package reference</a> for examples.</p>
${builtinJson ? codeBlock(builtinJson.text, builtinJson.lang) : ''}</details>
<ul class="chips">${builtin.map((k) => `<li><a href="#${esc(k.name)}">${esc(k.package)}</a></li>`).join('')}</ul>
${builtin.map((k) => `<h2 id="${esc(k.name)}">${esc(k.package)}${k.versions.length ? `<span class="badge">${esc(k.versions.at(-1)!.version)}</span>` : ''}</h2>
<p>${esc(builtinText(k))} Its default output, <a href="${u(`nodes/package.html#${k.package}`)}"><code>${esc(k.package)}</code></a> alone, lines them up.</p>
<div class="grid small">
${k.outputs.map((o) => card(o.type, o.name, k.name)).join('\n')}
</div>`).join('\n')}`;
});

page({
  out: 'examples/index.html',
  title: 'Code examples',
  nav: 'examples',
  description: `${examples.length} TopoTopo examples, each a worked answer to a real request with a card that says what goes in and what comes out: terrain, PCG, instancing, remeshing, textures, simulation.`,
}, () => `<h1>Code examples</h1>
<p class="intro">${examples.length} sample graphs for the TopoTopo command line. Looking for a model to edit or download? <a href="${LIBRARY}">Browse the Library →</a></p>
<details><summary>Run an example</summary>
<p>Download a graph and run it with the <a href="${u(releases[0].out)}">TopoTopo CLI</a>. For example, <code>topotopo ${esc(heroExamples[0].name)}.json --render out.png --export out.glb</code> creates a render and a mesh. See <a href="${esc(repoUrl('docs/examples.md'))}">how the examples are tested</a>.</p></details>
<ul class="chips">${examples.map((e) => `<li><a href="#${esc(e.name)}">${esc(e.name)}</a></li>`).join('')}</ul>
<div class="grid wide">
${examples.map((e) => `<article class="card render example" id="${esc(e.name)}">
${e.render ? `<a href="${u(useFile(e.render))}">${img(e.render, `${humanize(e.name)}: render of ${e.file}`)}</a>` : ''}
<div class="body">
<h2><a href="#${esc(e.name)}">${esc(e.card?.title ?? humanize(e.name))}</a></h2>
${e.card ? `<p>${inline(e.card.request)}</p>
<p class="meta">In: ${e.card.inputs.map((x) => `<code>${esc(x.name)}</code>`).join(', ')} · Out: ${e.card.outputs.map((x) => `<code>${esc(x.name)}</code> (${esc(x.kind)})`).join(', ')}</p>
<p class="meta">Promises: ${e.card.promises.map((x) => esc(x.text)).join(' ')}</p>` : e.description ? `<p>${inline(e.description)}</p>` : ''}
<ul class="chips types">${e.types.map((t) => `<li>${nodeLink(t)}</li>`).join('')}</ul>
<p class="meta"><a href="${u(useFile(e.file))}">${esc(path.basename(e.file))}</a>${e.card ? ` · <a href="${u(useFile(`examples/${e.name}.md`))}">card</a>` : ''} · ${e.nodes} node${e.nodes === 1 ? '' : 's'} · ${e.types.length} node type${e.types.length === 1 ? '' : 's'}</p>
</div>
</article>`).join('\n')}
</div>`);

// ---------------------------------------------------------------------------------------------------------------------
// release notes, 404

function docPage(src: string, out: string, nav: string, extraSidebar = ''): void {
  const tokens = marked.lexer(read(src));
  const h1 = tokens.find((t) => isHeading(t) && (t as Tokens.Heading).depth === 1) as Tokens.Heading | undefined;
  const title = h1 ? plain(h1.text) : path.basename(src, '.md');
  const sections = tokens.filter((t) => isHeading(t) && (t as Tokens.Heading).depth === 2).map((t) => plain((t as Tokens.Heading).text));
  page({ out, title, nav, description: clip(`${title}: ${sections.join(', ')}.`, 200) }, () => {
    const ctx = newCtx(src, true);
    const html = renderTokens(tokens, ctx);
    const toc: string[] = [];
    for (let i = 0; i < ctx.toc.length; i++) {
      const h = ctx.toc[i];
      if (h.depth !== 2) continue;
      const subs: string[] = [];
      while (ctx.toc[i + 1]?.depth === 3) { const s = ctx.toc[++i]; subs.push(`<li><a href="#${esc(s.id)}">${s.html}</a></li>`); }
      toc.push(`<li><a href="#${esc(h.id)}">${h.html}</a>${subs.length ? `<ul>${subs.join('')}</ul>` : ''}</li>`);
    }
    return `<div class="with-sidebar">
<aside class="sidebar"><div>
<h2>On this page</h2>
<ul>${toc.join('\n')}</ul>
${extraSidebar}
<h2>Source</h2>
<ul><li><a href="${esc(repoUrl(src))}">${esc(src)}</a></li></ul>
</div></aside>
<div class="content">
${html}
</div>
</div>`;
  });
}

for (const r of releases) {
  cur = { out: r.out, title: '', description: '', nav: '' };
  const others = releases.length > 1 ? `<h2>Releases</h2>\n<ul>${releases.map((o) => `<li><a href="${u(o.out)}"${o === r ? ' aria-current="page"' : ''}>${esc(o.version)}</a></li>`).join('')}</ul>` : '';
  docPage(r.src, r.out, 'releases', others);
}

page({ out: '404.html', title: 'Page not found', nav: '', abs: true, description: 'There is no page at this address.' }, () => `<div class="notfound">
<h1>Page not found</h1>
<p>This page may have moved. You can still browse models or find the guide you need.</p>
<p class="cta"><a class="button primary" href="${LIBRARY}">Browse the Library</a><a class="button" href="${u('docs/index.html')}">Docs</a><a class="button" href="${u('index.html')}">Home</a></p>
</div>`);

// where the mailing list's confirmation link lands (Kit form settings → Confirmation email → redirect URL); not in the sitemap
page({ out: 'subscribed.html', title: 'Subscribed', nav: '', abs: true, description: 'You are on the TopoTopo mailing list.' }, () => `<div class="notfound">
<h1>You're subscribed! 😲😊🥰</h1>
<p>Thanks for confirming. TopoTopo news comes about once a month: releases, new packs and free stuff. Every email has an unsubscribe link.</p>
<p>A star on GitHub helps others find TopoTopo. Follow along on YouTube for new builds.</p>
<p class="cta"><a class="button primary" href="${esc(REPO)}">Star on GitHub</a><a class="button" href="${YOUTUBE}?sub_confirmation=1">Subscribe on YouTube</a><a class="button" href="${u('index.html')}">Home</a></p>
</div>`);

// ---------------------------------------------------------------------------------------------------------------------
// write

if (path.resolve(SITE_DIR) !== path.join(ROOT, 'site')) throw new Error(`gen-site: unexpected output directory ${SITE_DIR}`);
fs.rmSync(SITE_DIR, { recursive: true, force: true });
const write = (rel: string, data: string | Uint8Array) => {
  const abs = path.join(SITE_DIR, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
};
for (const p of pages) write(p.out, p.html!);
for (const [site, repo] of copies) write(site, fs.readFileSync(path.join(ROOT, repo)));
write('try/Ridgewater.topo', portableBytes(path.join(ROOT, 'scripts/site/try/ridgewater')));
write('try/Ridgewater-River.topo', portableBytes(path.join(ROOT, 'scripts/site/try/river')));
// the favicon is the brand mark (docs/brand/mark.svg) cropped to its bounds so it fills a 16 px tab icon
write('favicon.svg', fs.readFileSync(path.join(ROOT, 'docs/brand/mark.svg'), 'utf8').replace(/viewBox="0 0 256 256" width="256" height="256"/, 'viewBox="16 17 224 224" width="224" height="224"'));
write('CNAME', DOMAIN + '\n');
write('.nojekyll', '');
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\nSitemap: ${SITE_URL}/library-sitemap.xml\n`);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages
  .filter((p) => !p.abs).map((p) => `  <url><loc>${esc(`${SITE_URL}/${p.out.replace(/(^|\/)index\.html$/, '$1')}`)}</loc></url>`).join('\n')}\n</urlset>\n`);

const files = listFiles(SITE_DIR);
const size = (f: string) => fs.statSync(path.join(SITE_DIR, f)).size;
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const total = files.reduce((s, f) => s + size(f), 0);
const pageBytes = pages.reduce((s, p) => s + size(p.out), 0);
for (const p of pages) console.log(`  ${p.out.padEnd(28)} ${kb(size(p.out)).padStart(10)}`);
const imgs = files.filter((f) => /\.(png|jpe?g|svg)$/.test(f));
console.log(`site/: ${pages.length} pages (${kb(pageBytes)}), ${imgs.length} images (${(imgs.reduce((s, f) => s + size(f), 0) / 1048576).toFixed(2)} MB), ` +
  `${files.length} files, ${(total / 1048576).toFixed(2)} MB total; ${nodeDefs.length} node types, ${builtinOutputs.length} outputs of TopoTopo's own packages, ${examples.length} examples`);
if (total > SIZE_LIMIT) { console.log(`FAIL the site is over the ${SIZE_LIMIT / 1048576} MB budget`); process.exit(1); }

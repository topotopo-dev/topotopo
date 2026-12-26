// Match the finished asset. A requested color or detail in a challenge prompt
// need not have made it into the result.
export const normal=s=>String(s??'').toLowerCase().normalize('NFD')
  .replace(/\p{Diacritic}/gu,'').replace(/[^\p{Letter}\p{Number}]+/gu,' ').trim();
const tokens=s=>s.split(' ').filter(Boolean);
const ignored=new Set(['a','an','the','with','for','of','and','in','at','by','that','is','are','has','have',
  'having','which','please','show','find','me','want','looking','some','need','my','to']);
const exclusionWords=new Set(['no','not','without','excluding','except']);
const joinWords=new Set(['with','including','but','plus']);
const irregular=new Map([['wooden','wood'],['shelves','shelf'],['leaves','leaf'],['knives','knife'],
  ['feet','foot'],['teeth','tooth'],['people','person'],['children','child']]);
const useful=s=>tokens(normal(s)).filter(w=>!ignored.has(w));

function comparable(a,b){
  const s=irregular.get(a)??a, q=irregular.get(b)??b;
  return s===q||s+'s'===q||s===q+'s'||s+'es'===q||s===q+'es';
}

function parseQuery(query){
  const positive=[],excluded=[];
  let negative=null,valid=true;
  const finish=()=>{
    if(negative===null)return;
    if(negative.length)excluded.push([...new Set(negative)]);
    else valid=false;
    negative=null;
  };
  for(const w of tokens(normal(query))){
    if(exclusionWords.has(w)){
      finish();
      negative=[];
    }else if(negative!==null&&joinWords.has(w)){
      finish();
    }else if(negative!==null&&(w==='and'||w==='or')){
      finish();
      negative=[];
    }else if(!ignored.has(w)){
      (negative??positive).push(w);
    }
  }
  finish();
  // "Park props" is a request for the setting, not a literal prop label.
  const generic = new Set(['props','assets','models','prop','asset','model']);
  if (positive.some(word => !generic.has(word) && word !== 'game' && word !== '3d')) {
    for (let i=positive.length-1;i>=0;i--) {
      if (!generic.has(positive[i])) continue;
      if (!positive[i].endsWith('s') && !['3d','game'].includes(positive[i-1])) continue;
      const start = i;
      while (i > 0 && ['game','3d'].includes(positive[i-1])) i--;
      positive.splice(i,start-i+1);
    }
  }
  return {positive,words:[...new Set(positive)],term:positive.join(' '),excluded,valid};
}

// Match compound synonyms as a unit. Searching for "coffee" alone
// must never find an empty cup through the shared synonym "coffee cup".
function aliasMatches(row,query){
  return !row.alias||row.words.every(w=>query.some(q=>comparable(q,w)));
}

// Exclusions consult indexed facts only, independent of titles and notes.
function excludes(rows,clause){
  const eligible=rows.filter(row=>aliasMatches(row,clause));
  return clause.every(w=>eligible.some(row=>row.words.some(token=>comparable(token,w))));
}

function identityMatches(identities,query){
  const matched=new Set();
  for(const phrase of identities){
    for(let i=0;i+phrase.length<=query.length;i++){
      if(phrase.every((w,j)=>comparable(w,query[i+j]))){
        for(let j=0;j<phrase.length;j++)matched.add(query[i+j]);
      }
    }
  }
  return matched;
}

// Evaluate every constraint on one version. A green build and a separate brass
// build must never qualify their shared asset for "green brass".
export function libraryAssets(challenges, relevance, { model, effort, category, tunable, sort } = {}) {
  const cards = [];
  for (const asset of challenges) {
    if (category && asset.category !== category) continue;
    const matches = [];
    for (const run of asset.runs) {
      if ((model && model !== run.model) || (effort && effort !== run.effort) || (tunable && !run.fields.length)) continue;
      const score = relevance(run);
      if (score >= 0) matches.push({ run, score });
    }
    if (!matches.length) continue;
    // Keep the curated order for ties. Sorting the shelf shouldn't change a download.
    matches.sort((a, b) => b.score - a.score);
    cards.push({
      asset, cover: matches[0].run, score: matches[0].score, matches: matches.map(m => m.run),
      newest: matches.reduce((date, { run }) => (run.date || '') > date ? run.date : date, ''),
    });
  }
  if (sort === 'Newest') return cards.sort((a, b) => b.newest.localeCompare(a.newest));
  if (sort === 'Name') return cards.sort((a, b) => a.asset.title.localeCompare(b.asset.title));
  return cards.sort((a, b) => b.score - a.score);
}

export function tagCounts(cards) {
  const counts = new Map();
  for (const { matches } of cards) {
    const names = new Set(matches.flatMap(r => [...Object.keys(r.tags || {}), ...Object.keys(r.related || {})]));
    for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return counts;
}

// Keep sibling-only traits separate from the tags attached to the visible build.
export function versionTags(asset, run) {
  const all = new Set(asset.runs.flatMap(r => Object.keys(r.tags || {})));
  const shared = [], extra = [], others = [];
  const tags = run.tags || {};
  for (const label of all) {
    if (!tags[label]) others.push(label);
    else if (asset.runs.every(r => r.tags?.[label])) shared.push(label);
    else extra.push(label);
  }
  const best = (a, b) => Number(b === asset.subject) - Number(a === asset.subject) ||
    tags[b] - tags[a] || a.localeCompare(b);
  return { shared: shared.sort(best), extra: extra.sort(best), others: others.sort() };
}

// Related terms describe a plausible setting, use, style or mood. They can
// help a search but must never override an object's measured or reviewed facts.
export function makeSearch(challenges, directory = {}) {
  function wordScore(row,w){
    if(row.words.some(token=>comparable(token,w)))return row.n;
    // A complete setting has meaning of its own. "park" should not
    // match "parking", even when it occurs in a multi-word query.
    if(directory[w]?.facet === 'Setting')return 0;
    return row.prefix&&w.length>=3&&row.words.some(token=>token.startsWith(w))?row.n*.56:0;
  }
  function best(rows,w){return rows.reduce((v,row)=>Math.max(v,wordScore(row,w)),0);}
  const index = new Map(), totals = new Map();
  for (const asset of challenges) {
    const siblings = [], identities = [asset.id, asset.subject,
      ...(directory[asset.subject]?.aliases || [])].map(useful).filter(a => a.length);
    for (const r of asset.runs) {
      const facts = [], names = [], contexts = [];
      function add(list, label, n, alias = false, original = label) {
        const words = useful(label);
        if (words.length) list.push({ words, text:words.join(' '), n, alias, prefix:!alias && list !== contexts, label:original });
      }
      add(names, asset.title, 109);
      add(names, r.title, 109);
      add(names, asset.category, 72);
      add(names, asset.id, 78);
      add(names, r.model, 80);
      add(names, r.effort, 80);
      for (const [label, score] of Object.entries(r.tags || {})) {
        totals.set(label, (totals.get(label) || 0) + score);
        add(facts, label, score);
        for (const alias of directory[label]?.aliases || []) add(facts, alias, score - 2, true, label);
      }
      for (const [label, score] of Object.entries(r.related || {})) {
        add(contexts, label, Math.min(score, 64), true);
        for (const alias of directory[label]?.aliases || []) add(contexts, alias, Math.min(score, 64) - 2, true, label);
      }
      siblings.push(...facts);
      index.set(r.key, { subject:asset.subject, facts, names, contexts, siblings, identities });
    }
  }

  // Distinctiveness only affects suggestions. Even a ubiquitous tag can be
  // searched for explicitly. Prefer details from different facets on a card.
  function highlights(r, limit = 3) {
    const tags = r.tags || {};
    if (limit <= 0) return [];
    const weight = (tag) => tags[tag] - (totals.get(tag) + 500) / (index.size + 10)
      + (['Style', 'Color', 'Vibe', 'Material', 'Surface'].includes(directory[tag]?.facet) ? 9 : 0);
    const used = new Set(), result = [];
    const subject = index.get(r.key)?.subject;
    if (subject && tags[subject]) {
      result.push(subject);
      used.add(directory[subject]?.facet);
      if (result.length === limit) return result;
    }
    for (const tag of Object.keys(tags).sort((a, b) => weight(b) - weight(a))) {
      const facet = directory[tag]?.facet;
      if (!facet || used.has(facet) || ['Object', 'Small objects'].includes(facet)) continue;
      used.add(facet);
      result.push(tag);
      if (result.length >= limit) break;
    }
    return result;
  }

  function compile(text, selected) {
    const parsed = parseQuery(text), filters = [...selected];
    const valid = parsed.valid && parsed.excluded.every(clause =>
      [...index.values()].some(entry => excludes(entry.facts, clause)));
    // Require a known detail phrase as a whole. A round speaker and a
    // linear dial cannot qualify the version for "round dial".
    const known = new Map();
    const hasPhrase = row => row.words.length > 1 && parsed.positive.some((_, i) =>
      row.words.every((word,j) => i+j < parsed.positive.length && comparable(word,parsed.positive[i+j])));
    function rank(r, why) {
      const entry = index.get(r.key);
      if (!entry || !valid) return -1;
      let score=0, bonus=0;
      for (const tag of filters) {
        const weight=r.tags?.[tag] || r.related?.[tag];
        if (!weight) return -1;
        score += weight;
        if (entry.names[0]?.words.includes(normal(tag))) score += 100;
        why?.add(tag);
      }
      if (parsed.excluded.some(clause => excludes(entry.facts, clause))) return -1;
      if (!parsed.words.length) return score;
      const available = rows => rows.filter(row => aliasMatches(row, parsed.words));
      // A compound setting (for instance "amusement park") has its own
      // meaning. Don't promote it on a fragment with a distinct setting.
      const facts = available(entry.facts).filter(row => !row.words.some(w =>
        directory[w]?.facet === 'Setting' && row.words.length > 1 && parsed.term === w &&
        row.words.at(-1) === w && !r.tags?.[w]));
      const contexts = available(entry.contexts);
      const identity = identityMatches(entry.identities, parsed.positive);
      if (!known.has(entry.siblings)) {
        const rows = available(entry.siblings);
        const required = new Set(rows.filter(row => directory[row.label]?.facet === 'Detail' && hasPhrase(row))
          .map(row => row.label));
        known.set(entry.siblings, { required, tokens:new Set(parsed.words.filter(w => best(rows, w))) });
      }
      const {required, tokens} = known.get(entry.siblings);
      for (const label of required) {
        if (!r.tags?.[label]) return -1;
        why?.add(label);
      }
      for (const row of [...entry.names, ...facts]) {
        if (row.text === parsed.term) bonus = Math.max(bonus, row.n * 2);
        else if (row.text.startsWith(parsed.term + ' ')) bonus = Math.max(bonus, row.n * (row === entry.names[0] ? 1.5 : .66));
      }
      for (const w of parsed.words) {
        const fact = best(facts, w);
        if (!fact && !identity.has(w) && tokens.has(w)) return -1;
        const name = best(entry.names,w), context = best(contexts,w);
        const value = Math.max(fact, name, context);
        if (!value) return -1;
        score += value;
        if (why) {
          const rows = fact === value ? facts : name === value ? entry.names : contexts;
          why.add(rows.find(row => wordScore(row,w) === value).label);
        }
      }
      return score + bonus;
    }
    return rank;
  }
  function query(text, selected = []) {
    const rank = compile(text, selected);
    return run => rank(run);
  }
  function reasons(text, run, selected = []) {
    const why = new Set();
    return compile(text, selected)(run, why) < 0 ? [] : [...why];
  }
  return { highlights, query, reasons };
}

// The cook state the page shows in the status bar and above the Controls: what is cooking (the node, the time), how
// the last cook ended (its time, the failing node and message, where it was stopped), and the progress of a package
// update's before/after. The server sends the state ({cook} and {compare} events, /api/graphs); between events the
// page counts the time itself. Plain functions, tested in Node (test/viewer-logic.ts).

/** "850 ms", "12.3 s", "2 min 05 s". */
export function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

const firstLine = (s) => String(s ?? '').split('\n')[0];

/** The progress row above the published output cards. */
export function progressLine(progress) {
  const { total = 0, ready = 0, failed = 0, cooking, left_ms } = progress ?? {};
  const done = ready + failed, loading = done < total;
  const hidden = total <= 1 || (!loading && !failed);
  let text = loading ? `${ready} of ${total} ready` : `${ready} ready`;
  if (loading && cooking) text += ` · Building ${cooking}`;
  if (loading && left_ms != null) {
    const time = left_ms < 60000 ? `${Math.ceil(left_ms / 1000)} s` : `${Math.ceil(left_ms / 60000)} min`;
    text += ` · about ${time} left`;
  }
  if (failed) text += ` · ${failed} failed`;
  return { text, done, total, hidden };
}

/** The cook or wait shown on one loading card. */
export function waitLine(item) {
  if (item.line === 1) return 'Up next';
  if (item.line > 1) return `Waiting (${item.line} ahead)`;
  return 'Building…';
}

/** A cook shows as running once it has run this long (ms): shorter ones do not flicker. */
export const SHOW_AFTER = 150;

/**
 * The line for a graph's cook state: {kind, text, title}. kind: "running", "stopping", "ok", "failed", "stopped" or
 * "none". `state`: {running: {cooks, kinds, elapsed, node, nodeElapsed, inner, stopping} | null, last: {ok, ms,
 * stopped?, error?: {node, message}} | null}; `since`: ms since it arrived, added to the running times. `preview`: why the
 * cooked result could not be shown ("preview failed: …", the GLB route's or the page's), a failure the view keeps the
 * last shown result through.
 */
export function cookLine(state, since = 0, preview = null) {
  const r = state?.running;
  if (r && (r.elapsed + since >= SHOW_AFTER || r.stopping)) {
    const where = r.node ? `${r.node}${r.inner ? ` › ${r.inner}` : ''}` : '';
    const total = fmtDuration(r.elapsed + since);
    const node = r.node ? `${r.node} has been running for ${fmtDuration(r.nodeElapsed + since)}` : 'between nodes';
    if (r.stopping) {
      return {
        kind: 'stopping', text: `Stopping${where ? ` after ${where}` : ''} · ${total}`,
        title: `${node}. The build stops after the current node finishes. The view keeps the last finished result.`,
      };
    }
    const verb = r.kinds?.length && r.kinds.every((k) => k === 'export') ? 'Exporting' : 'Building';
    if (r.superseded && where) {
      return {
        kind: 'running', text: `${verb} ${where} · New value queued · ${total}`,
        title: `${node}. The build uses the latest value after this node finishes. Earlier changes are skipped.`,
      };
    }
    return { kind: 'running', text: `${verb}${where ? ` ${where}` : ''} · ${total}`, title: `${node}${r.cooks > 1 ? ` (${r.cooks} builds of this graph)` : ''}. Stop waits for the current node to finish. Changing a value starts a new build.` };
  }
  const l = state?.last;
  // the cook ended well but its result cannot be shown: said like a failed cook (a failed or stopped one says more)
  const shown = preview && !l?.stopped && l?.ok !== false
    ? { kind: 'failed', text: firstLine(preview), title: `${preview} The build finished. The view keeps the last result it could display.` } : null;
  if (!l) return shown ?? { kind: 'none', text: '', title: '' };
  if (l.stopped) return { kind: 'stopped', text: `Stopped at ${l.stopped}. Showing the last finished result.`, title: 'Change a value or save the graph file to build again.' };
  if (!l.ok) {
    const msg = l.error?.message ?? 'failed';
    return { kind: 'failed', text: `Build failed at ${l.error?.node ?? 'the graph'}. ${firstLine(msg)}`, title: `${l.error?.node ?? ''}: ${msg}` };
  }
  if (shown) return shown;
  return { kind: 'ok', text: `Built in ${fmtDuration(l.ms)}`, title: `The full graph took ${fmtDuration(l.ms)} to build.` };
}

/** True while a cook state shows a cook in progress (the page then ticks its time). */
export const isRunning = (state) => !!state?.running;

/**
 * The line for the before/after of a package update in progress (src/viewer/packages.ts): {kind, text, title}, kind
 * "running" or "stopping". `state`: {package, from, to, done, total, what, elapsed, stopping}; `since`: ms since it
 * arrived, added to the time.
 */
export function compareLine(state, since = 0) {
  const total = fmtDuration(state.elapsed + since);
  const head = `${state.package}${state.from && state.to ? ` ${state.from} → ${state.to}` : ''}`;
  if (state.stopping) {
    return {
      kind: 'stopping', text: `Stopping comparison for ${head} · ${total}`,
      title: 'The comparison stops after the current node finishes. Results so far stay available.',
    };
  }
  const step = state.total ? `${Math.min(state.done + 1, state.total)}/${state.total} ` : '';
  return {
    kind: 'running', text: `Comparing ${head} · ${step}${state.what} · ${total}`,
    title: 'This checks each use with both versions. Stop waits for the current node to finish and keeps the results so far.',
  };
}

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { launchTarget, enqueueOpen, splashPage } = require('./main.cjs');
const { importBench } = require('./bench.cjs');

const key = '86c4c1110f35f3c0df8968bd';
const link = 'topotopo://bench/' + key;
const signal = new AbortController().signal;
const bytes = Buffer.from([80, 75, 3, 4, 33]);

test('Bench retries share an in-flight launch, but later opens still start fresh', () => {
  const first = launchTarget([link], process.cwd());
  const second = { kind: 'bench', key: 'f'.repeat(24) };
  const queue = [first];
  assert.equal(enqueueOpen(queue, launchTarget([link.toUpperCase()], process.cwd())), false);
  assert.equal(enqueueOpen(queue, second), true);
  assert.equal(enqueueOpen(queue, first), false);
  assert.equal(enqueueOpen(queue, second), false);
  assert.deepEqual(queue, [first, second]);
  queue.shift();
  assert.equal(enqueueOpen(queue, first), true);
  assert.deepEqual(queue, [second, first]);
});

test('the first splash is self-contained and errors replace progress', () => {
  const page = decodeURIComponent(splashPage('YWJj'));
  assert.match(page, /role="progressbar"/);
  assert.match(page, /id="stage"/);
  assert.match(page, /prefers-reduced-motion/);
  assert.doesNotMatch(page, /https?:\/\//);
  const error = decodeURIComponent(splashPage('', '<failure>'));
  assert.doesNotMatch(error, /role="progressbar"|<failure>/);
  assert.match(error, /&lt;failure>/);
});

test('Bench reports transfer progress and distinguishes a missing public project', async () => {
  const progress = [];
  const payload = new ReadableStream({
    start(c) { c.enqueue(bytes.slice(0, 3)); c.enqueue(bytes.slice(3)); c.close(); },
  });
  await importBench(key, async () => {}, signal, async () =>
    new Response(payload, { headers: { 'content-length': bytes.length } }), value => progress.push(value));
  assert.deepEqual(progress, [3 / 5, 1]);
  await assert.rejects(importBench(key, assert.fail, signal, async () => new Response(null, { status: 404 })),
    { status: 404, message: /HTTP 404/ });
});

test('Bench activation works with the Windows command line and refuses unrelated locations', () => {
  for (const argv of [[link], ['--', link], ['--', link.toUpperCase()]])
    assert.deepEqual(launchTarget(argv, process.cwd()), { kind: 'bench', key });
  for (const input of [link + '/file.topo', link + '?path=other.topo', link + '#', link + '1',
    link.slice(0, -1), 'topotopo://example.org/' + key, 'topotopo://bench/../' + key]) {
    assert.equal(launchTarget(['--', input], process.cwd()), null);
  }
  assert.equal(launchTarget([link, link], process.cwd()), null);
  assert.equal(launchTarget([], process.cwd()), null);
  assert.equal(launchTarget(['sample.topo'], process.cwd()).kind, 'package');
});

test('the official project goes through the portable importer, with only the editable copy retained', async () => {
  for (const fail of [false, true]) {
    let archive;
    const project = importBench(key, async file => {
      archive = file;
      assert.deepEqual(await fs.readFile(file), bytes);
      if (fail) throw new Error('Rejected by portable importer');
      return 'opened';
    }, signal, async (url, opts) => {
      assert.equal(url, 'https://bench.topotopo.dev/run/' + key + '/project.topo');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.credentials, 'omit');
      return new Response(bytes);
    });
    if (fail) await assert.rejects(project, /Rejected by portable importer/);
    else assert.equal(await project, 'opened');
    await assert.rejects(fs.stat(archive), { code: 'ENOENT' });
  }
});

test('no import of missing, oversized or non-project data', async () => {
  const never = () => assert.fail('Unexpected request or import');
  await assert.rejects(importBench('other', never, signal, never), /Invalid Bench/);
  for (const response of [
    new Response(bytes, { status: 404 }),
    new Response(bytes, { headers: { 'content-length': 26 * 1024 ** 2 } }),
    new Response('an HTML response'),
  ]) await assert.rejects(importBench(key, never, signal, async () => response), /Bench project/);
  await assert.rejects(importBench(key, never, AbortSignal.abort(), async () => new Response(bytes)), { name: 'AbortError' });
});

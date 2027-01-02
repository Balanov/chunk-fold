import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { Script } from 'node:vm'
import { readFileSync } from 'node:fs'
import { pack, tokens } from './fold.mjs'
import { parseEvents, buildIndex, requestFor, respond, measureOne, batchInfo } from './agent.mjs'

test('demo distinguishes a first-line scan from the full packet and the selected original', () => {
  const output = execFileSync(process.execPath, ['triage.mjs', 'demo'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    timeout: 15000,
  })
  assert.match(output, /24948.*NOT NULL constraint failed: users.email/)
  assert.match(output, /17500.*raw/i)
  assert.match(output, /2954.*lossless/i)
  assert.match(output, /1300.*first line/i)
  assert.match(output, /157.*22.*210.*389/)
})

test('the CLI hint runs outside a source checkout without a registry or extra packages', () => {
  const run = (...args) =>
    spawnSync(process.execPath, ['../triage.mjs', ...args], {
      cwd: new URL('./examples/', import.meta.url),
      timeout: 15000,
    })
  const demo = run('demo')
  assert.equal(demo.status, 0, demo.stderr.toString())
  const hint = demo.stdout.toString().split('Read the original: ').at(-1).trim().split(' ')
  assert.equal(hint[0], 'node')
  const original = spawnSync(process.execPath, hint.slice(1), {
    cwd: new URL('./examples/', import.meta.url),
    timeout: 15000,
  })
  assert.equal(original.status, 0, original.stderr.toString())
  const line = readFileSync(new URL('./incident/workers.jsonl', import.meta.url), 'utf8').split('\n')[29]
  assert.deepEqual(original.stdout, Buffer.from(line + '\n'))
  assert.equal(run('get', '--sample', 'bad-id').status, 2)
})

test('the main CLI can pack, unpack and inspect a user log via stdin from a different directory', () => {
  const main = (cmd, input) =>
    spawnSync(process.execPath, ['../triage.mjs', cmd, '-'], {
      cwd: new URL('./examples/', import.meta.url),
      input,
      timeout: 15000,
    })
  const input = readFileSync(new URL('./incident/workers.jsonl', import.meta.url))
  const packet = main('pack', input)
  assert.equal(packet.status, 0, packet.stderr.toString())
  assert.ok(packet.stdout.length < input.length)
  assert.deepEqual(main('unpack', packet.stdout).stdout, input)
  assert.deepEqual(JSON.parse(main('stats', input).stdout).o200k_base, [17500, 2954])
  assert.equal(main('verdict', packet.stdout).stdout.toString().trimEnd().split('\n').length, 100)
})

test('browser JSONL mode returns exactly the same handle and bytes as the CLI, not the SQLite example', async () => {
  const shared = await import('./decision.mjs')
  assert.equal(typeof shared.localBatch, 'function')
  const sample = (pid, stderr) => JSON.stringify({ pid, command: 'worker', exit_code: 2, stderr })
  const special = sample(22, '<img onerror=boom> ✨ ' + String.fromCharCode(10) + '    at run')
  const bytes = Buffer.from('\ufeff' + [sample(22, 'timeout'), sample(7, 'timeout'), special].join('\r\n'))
  const local = await shared.localBatch(bytes)
  const cli = buildIndex(bytes)
  assert.deepEqual(local.request, requestFor(cli.summary))
  assert.equal(respond(local, local.request).record, special)
  assert.equal(local.events[0].record, '\ufeff' + sample(22, 'timeout') + '\r\n')
  assert.deepEqual(
    local.groups.map((g) => g.members.length),
    [2, 1],
  )
  assert.equal(local.events[2].id, cli.namespace + ':3')
  assert.throws(() => respond(cli, { name: 'read_event', id: '84f6dd7c731c41c6:30' }))
})

test('local mode rejects oversized or invalid inputs; tied groups and all-identical records never auto-select', async () => {
  const { localBatch } = await import('./decision.mjs')
  assert.equal(typeof localBatch, 'function')
  const row = (n) => JSON.stringify({ pid: n, command: 'check', exit_code: n }) + '\n'
  const sample = (s) => localBatch(Buffer.from(s))
  for (const value of [row(1), row(1) + row(2), row(1) + row(1), row(1) + row(2) + row(3) + row(3)]) {
    assert.equal((await sample(value)).request, null)
  }
  await assert.rejects(sample(row(1) + '{invalid}'), /event 2/)
  await assert.rejects(sample(''), /No events/)
  await assert.rejects(sample(row(1).repeat(4097)), /4096/)
  await assert.rejects(localBatch(Buffer.from([255])), /UTF-8/i)
  await assert.rejects(localBatch(new Uint8Array(4 * 1024 * 1024 + 1)), /4 MiB/)
})

test('offline replay contains only the checked public fixture, shared logic and the recorded exchange', () => {
  const load = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
  const html = load('./100-failures.html')
  const data = JSON.parse(html.match(/<script type="application\/json" id="run">([\s\S]+?)<\/script>/)[1])
  assert.equal(data.raw, load('./incident/workers.jsonl'))
  // The second example must be reversible, not three fabricated copies of the same error.
  assert.ok(data.foldExample, 'missing shared stack from examples/crash.fold')
  const { stack, entries, tag, bytes } = data.foldExample
  const original = load('./examples/crash.log')
  const packet = load('./examples/crash.fold')
  assert.deepEqual(
    entries.map((e) => [e.exit, e.cause]),
    [
      [1, 'disk full on volume A'],
      [137, 'disk full on volume A'],
      [1, 'disk full on volume B'],
    ],
  )
  assert.deepEqual(bytes, [Buffer.byteLength(original), Buffer.byteLength(packet)])
  assert.equal(entries.map((e) => e.header + '\n' + stack + '\ncause: ' + e.cause + '\n').join(''), original)
  assert.equal(
    entries.map((e) => e.header + '\n' + tag + '\ncause: ' + e.cause + '\n').join(''),
    packet.split('\n---\n')[1],
  )
  assert.deepEqual(data.proof, JSON.parse(load('./incident/proof.json')))
  assert.equal(data.checks.exactRecoveries, 100)
  assert.equal(data.checks.negativeControls.length, 3)
  assert.ok(html.includes(load('./decision.mjs').replace(/^export /gm, '')))
  assert.doesNotMatch(html, /<script [^>]*src=|<link [^>]*stylesheet|<iframe|\bfetch\(/i)
  new Script(html.match(/<script>([\s\S]+?)<\/script>/)[1])
})

test('new cases change both the actual outlier and its diagnostic, with one consistent exchange per round', async () => {
  const html = readFileSync(new URL('./100-failures.html', import.meta.url), 'utf8')
  const data = JSON.parse(html.split('<script type="application/json" id="run">')[1].split('</script>')[0])
  assert.ok(data.cases?.length >= 6, 'a cosmetic tile shuffle still has only one recording')
  const { openCase, nextCase, resolveCase } = await import('./web/rounds.mjs')
  const ids = new Set(),
    positions = new Set(),
    errors = new Set()
  assert.equal(resolveCase(data.cases, 'sqlite', 0.91), 0)
  assert.equal(resolveCase(data.cases, 'not-real', 0), 0)
  assert.notEqual(resolveCase(data.cases, '', 0), resolveCase(data.cases, '', 0.95))
  let at = 0
  for (let n = 0; n < data.cases.length; n++) {
    const c = data.cases[at],
      round = openCase(c)
    assert.equal(resolveCase(data.cases, c.key, 0), at)
    const reference = buildIndex(Buffer.from(round.raw), () => c.proof.consoleNN)
    const result = measureOne(reference)
    assert.deepEqual(result, c.proof.run)
    assert.deepEqual(round.request, result.request)
    assert.deepEqual(reference.verdict, c.proof.verdict)
    assert.equal(reference.namespace, c.proof.namespace)
    assert.equal(reference.events.length, 100)
    assert.ok(reference.events.every((e) => e.row.exit_code === 1))
    assert.deepEqual(
      result.summary.groups.map((g) => g.count),
      [1, 99],
    )
    assert.equal(c.proof.inference.consoleEquivalent, 100)
    assert.equal(pack(reference.input).after, c.proof.lossless.tokens)
    assert.equal(round.items[round.outlier].record, result.response.record)
    assert.equal(round.outlier + 1, c.proof.control.rareOrdinal)
    ids.add(c.key)
    positions.add(round.outlier)
    errors.add(JSON.parse(result.response.record).stderr.split('\n')[0])
    at = nextCase(at, data.cases.length)
  }
  for (const set of [ids, positions, errors]) assert.equal(set.size, data.cases.length)
  assert.equal(at, 0)
  const tampered = structuredClone(data.cases[1])
  tampered.proof.run.request.id = data.proof.run.request.id
  assert.throws(() => openCase(tampered))
})

test('shipped recording replays the real read_event exchange and the exact bytes', () => {
  const load = (f) => readFileSync(new URL('./incident/' + f, import.meta.url))
  const proof = JSON.parse(load('proof.json'))
  const raw = load('workers.jsonl')
  const index = buildIndex(load('workers.fold'), () => proof.consoleNN)
  assert.deepEqual(index.input, raw)
  const records = raw.toString('utf8').match(/[^\n]+\n/g)
  assert.equal(records.length, 100)
  for (const [n, record] of records.entries()) {
    const id = proof.namespace + ':' + (n + 1)
    assert.equal(respond(index, { name: 'read_event', id }).record, record)
  }
  assert.deepEqual(measureOne(index), proof.run)
  assert.deepEqual(index.verdict, proof.verdict)
  assert.equal(index.groups.length, 2)
  assert.deepEqual(
    index.summary.groups.map((g) => g.count),
    [1, 99],
  )
  assert.ok(index.events.every((x) => x.row.exit_code === 1))
  assert.equal(
    index.events.filter((x) => x.row.stderr.includes('UNIQUE constraint failed: users.email')).length,
    99,
  )
  assert.ok(proof.run.response.record.includes('NOT NULL constraint failed: users.email'))
  const stdin = JSON.stringify(proof.run.request) + '\n'
  const actual = execFileSync(process.execPath, ['triage.mjs', 'serve', 'incident/workers.fold'], {
    cwd: import.meta.dirname,
    input: stdin,
    encoding: 'utf8',
    timeout: 10000,
  })
  const [summary, reply] = actual
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x))
  assert.deepEqual(reply, proof.run.response)
  assert.deepEqual(requestFor(summary), proof.run.request)
})
test('removing the singleton or making additional signatures never yields a made-up outlier', async () => {
  const { checkPositions } = await import('./controls.mjs')
  const proof = checkPositions()
  assert.equal(proof.exactRecoveries, 100)
  assert.equal(proof.uniquePidCount, 100)
  assert.equal(proof.firstLinesOnlyTokens, 1300)
  assert.equal(
    proof.negativeControls.every((c) => c.reads === 0),
    true,
  )
})
const fixture = (value = 'duplicate', pid = 1, code = 1) =>
  JSON.stringify({
    pid,
    command: 'insert',
    exit_code: code,
    stdout: '',
    stderr: 'SQL failure: ' + value + '\n' + 'frame 0123456789\n'.repeat(14),
  })
const lines = [fixture('duplicate', 476), fixture('missing', 476), fixture('duplicate', 133)]
const original = Buffer.from(lines.join('\r\n') + '\r\n')

test('the index reveals no raw diagnostic and one read returns the rare original, even with PID reuse', () => {
  const idx = buildIndex(original)
  assert.deepEqual(
    idx.summary.groups.map((g) => g.count),
    [1, 2],
  )
  assert.doesNotMatch(JSON.stringify(idx.summary), /SQL failure|missing|duplicate|frame 012345/)
  const ask = requestFor(idx.summary)
  assert.equal(respond(idx, ask).record, lines[1] + '\r\n')
  assert.equal(JSON.parse(respond(idx, ask).record).pid, 476)
  assert.equal(JSON.parse(respond(idx, ask).record).exit_code, 1)
  assert.equal(respond(idx, { name: 'read_event', id: idx.namespace + ':1' }).record, lines[0] + '\r\n')
})
test('the discriminator is not a fixed position, exit code, guessed PID or model label', () => {
  for (let at = 0; at < 100; at++) {
    const rows = Array.from({ length: 100 }, (_, i) =>
      fixture(i === at ? 'A' : 'B', 10000 + ((37 * i + at) % 100)),
    )
    const index = buildIndex(Buffer.from(rows.join('\n')))
    const r = measureOne(index)
    assert.equal(r.status, 'fetched')
    assert.equal(r.response.record, rows[at] + (at === 99 ? '' : '\n'))
    assert.equal(
      r.tokens.total,
      [r.summary, r.request, r.response].reduce((sum, x) => sum + tokens(JSON.stringify(x) + '\n'), 0),
    )
    assert.ok(r.tokens.total < r.tokens.raw)
  }
})
test('when every event repeats or multiple groups are singletons, do not invent a winner', () => {
  for (const rows of [[fixture(), fixture()], [fixture('a'), fixture('b')], [fixture()]]) {
    const idx = buildIndex(Buffer.from(rows.join('\n')))
    assert.equal(requestFor(idx.summary), null)
    assert.equal(measureOne(idx).status, 'no-unique-outlier')
  }
})
test('different commands, codes and streams never merge; identical events share model work', () => {
  const different = JSON.parse(lines[0])
  different.stdout = different.stderr
  different.stderr = ''
  const items = [
    lines[0],
    lines[2],
    fixture('duplicate', 34, 2),
    lines[2].replace('insert', 'delete'),
    JSON.stringify(different),
  ]
  const meta = batchInfo(Buffer.from(items.join('\n')))
  assert.equal(meta.groups.length, 4)
  assert.equal(meta.events.length, 5)
  assert.equal(meta.groups[0].members.length, 2)
})
test('lookup is restricted to this input and this one operation', () => {
  const index = buildIndex(original)
  const valid = requestFor(index.summary)
  const other = buildIndex(Buffer.from(original.toString().replace('missing', 'altered')))
  const wrong = [
    null,
    {},
    { name: 'read_event', id: '../private' },
    { name: 'exec', id: valid.id },
    { name: 'read_event', id: index.namespace + ':0' },
    { name: 'read_event', id: index.namespace + ':4' },
    { ...valid, path: 'elsewhere' },
    requestFor(other.summary),
  ]
  for (const q of wrong) assert.throws(() => respond(index, q))
})
test('UTF-8, BOM, escaped text and a final unterminated record are byte exact in raw and folded mode', () => {
  const text = Buffer.from('\ufeff' + [lines[0], lines[2], fixture('ёж 😺', 333)].join('\n'))
  const packet = pack(text)
  assert.ok(packet.folded)
  const i = buildIndex(text),
    j = buildIndex(packet.data)
  assert.deepEqual(i.summary, j.summary)
  assert.equal(measureOne(j).response.record, fixture('ёж 😺', 333))
  assert.equal(respond(j, { name: 'read_event', id: j.namespace + ':1' }).record, '\ufeff' + lines[0] + '\n')
})
test('an incomplete or malformed batch is not a successful analysis', () => {
  for (const s of [
    '',
    'bad-json',
    '{}',
    lines[0] + '\n\n' + lines[1],
    '{"pid":3,"exit_code":"0","command":"x"}',
  ]) {
    assert.throws(() => parseEvents(Buffer.from(s)))
  }
})
test('stdio accepts a real event handle and continues after rejecting an unrelated request', () => {
  const file = 'examples/verdict.jsonl'
  const idx = buildIndex(readFileSync(new URL(file, import.meta.url)))
  const id = idx.summary.groups[0].id
  const stdout = execFileSync(process.execPath, ['triage.mjs', 'serve', file], {
    cwd: import.meta.dirname,
    input: 'bad-json\n' + JSON.stringify({ name: 'read_event', id }) + '\n',
    encoding: 'utf8',
    timeout: 10000,
  })
  const [summary, bad, answer] = stdout
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(summary, idx.summary)
  assert.ok(bad.error)
  assert.equal(answer.id, id)
  assert.ok(JSON.parse(answer.record).pid)
  const nonexistent = spawnSync(process.execPath, ['triage.mjs', 'get', file, 'not-an-id'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  })
  assert.equal(nonexistent.status, 2)
  assert.equal(nonexistent.stdout, '')
})

test('JUnit fixture folds three identical failures and keeps the differing fourth', async () => {
  const { analyzeCI } = await import('./reports.mjs');
  const report = analyzeCI(readFileSync(new URL('./fixtures/repeated-failures.xml', import.meta.url)), { details: true });
  assert.equal(report.failedTests, 4);
  assert.equal(report.groups.length, 2);
  assert.deepEqual(report.groups.map(group => group.count), [3, 1]);
  assert.equal(report.groups[0].variants.length, 1);
  assert.equal(report.groups[0].variants[0].ids.length, 3);
  assert.match(report.groups[1].variants[0].fields.join(' '), /TypeError: invalid response schema/);
  assert.ok(report.groups[1].variants[0].ids[0].endsWith(':4'));
  assert.ok(!report.groups[0].variants[0].ids.includes(report.groups[1].variants[0].ids[0]));
});

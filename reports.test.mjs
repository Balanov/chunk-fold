import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pack, unpack } from './fold.mjs'

const analyze = async (value, options = {}) => {
  const { analyzeCI } = await import('./reports.mjs')
  const data = Buffer.isBuffer(value)
    ? value
    : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
  return analyzeCI(data, options)
}
test('Node JUnit can put test cases directly under testsuites without a suite wrapper', async () => {
  const xml = '<testsuites><testcase name="ok"/><testcase name="bad"><failure type="AssertionError">assert 2 == 1</failure></testcase></testsuites>'
  const result = await analyze(xml, { details: true })
  assert.equal(result.failedTests, 1)
  assert.equal(result.groups[0].category, 'Assertion')
  assert.equal(result.locations[0].name, 'bad')
  await assert.rejects(analyze('<testsuites/>'), /Invalid/)
  await assert.rejects(analyze('<testsuites><unknown><testcase/></unknown></testsuites>'), /Invalid/)
})

const js = {
  success: false,
  numFailedTests: 3,
  testResults: [
    {
      name: 'check.js',
      status: 'failed',
      assertionResults: [
        { title: 'A', status: 'failed', failureMessages: ['Timeout request_id=123\n    at run:5'] },
        { title: 'B', status: 'failed', failureMessages: ['Timeout request_id=456\n    at run:5'] },
        { title: 'C', status: 'failed', failureMessages: ['TypeError: bad status', 'HTTP 403'] },
        { title: 'D', status: 'passed' },
        { title: 'E', status: 'pending' },
      ],
    },
  ],
}
test('Jest-compatible JSON counts failed assertions, not each message or each failed suite', async () => {
  for (const format of ['auto', 'vitest', 'jest']) {
    const r = await analyze(js, { format, details: true })
    assert.equal(r.failedTests, 3)
    assert.equal(r.otherErrors, 0)
    assert.deepEqual(
      r.groups.map((g) => [g.count, g.exactVariants]),
      [
        [2, 2],
        [1, 1],
      ],
    )
    assert.deepEqual(r.groups[1].variants[0].fields, ['TypeError: bad status', 'HTTP 403'])
    assert.deepEqual(
      r.locations.map((l) => l.name),
      ['A', 'B', 'C'],
    )
    assert.ok(r.locations[1].source.endsWith('/assertionResults/1'))
  }
  assert.equal((await analyze({ testResults: [{ status: 'passed', assertionResults: [] }] })).failedTests, 0)
  assert.equal(
    (
      await analyze({
        testResults: [{ status: 'failed', message: 'Cannot find module', assertionResults: [] }],
      })
    ).otherErrors,
    1,
  )
  assert.doesNotMatch(JSON.stringify(await analyze(js)), /request_id|check.js|bad status/)
})

test('pytest-json-report retains failures in setup, call, teardown and collection without counting a test twice', async () => {
  const phase = { outcome: 'failed', longrepr: 'details', crash: { message: 'AttributeError: example' } }
  const result = await analyze(
    {
      exitcode: 1,
      summary: { failed: 1, error: 1 },
      tests: [
        { nodeid: 'a', outcome: 'failed', call: phase, teardown: phase },
        { nodeid: 'b', outcome: 'error', setup: phase },
        { nodeid: 'c', outcome: 'xfailed' },
      ],
      collectors: [{ nodeid: 'd', outcome: 'failed', longrepr: 'ModuleNotFoundError' }],
    },
    { details: true },
  )
  assert.equal(result.failedTests, 1)
  assert.equal(result.otherErrors, 3)
  assert.equal(result.locations.length, 4)
  assert.match(JSON.stringify(result.groups), /teardown/)
  assert.equal(
    (
      await analyze({
        summary: { total: 0 },
        exitcode: 2,
        collectors: [{ outcome: 'failed', longrepr: 'collection error' }],
        tests: [],
      })
    ).otherErrors,
    1,
  )
})

test('built-in pytest JUnit XML: CDATA, escapes, skips, collection and unmodified source bytes', async () => {
  const data = Buffer.from(
    '\ufeff<?xml version="1.0"?><testsuites>\r\n<testsuite name="pytest" failures="1" errors="1">' +
      '<testcase name="broken"><error message="collection failure">No module named x</error></testcase>' +
      '<testcase name="A &amp; B"><failure message="assert a &lt; b"><![CDATA[a is > b]]></failure></testcase>' +
      '<testcase name="C"><skipped/></testcase><testcase name="D"/></testsuite></testsuites>',
  )
  const copy = Buffer.from(data)
  const r = await analyze(data, { details: true })
  assert.equal(r.failedTests, 1)
  assert.equal(r.otherErrors, 1)
  assert.deepEqual(
    r.locations.map((l) => l.name),
    ['broken', 'A & B'],
  )
  assert.ok(
    r.groups.some(
      (g) => g.variants[0].fields.includes('a is > b') && g.variants[0].fields.includes('assert a < b'),
    ),
  )
  assert.ok(unpack(pack(data).data).equals(copy))
})

test('invalid, unrecognized, over-limit or DTD inputs do not masquerade as a green run', async () => {
  for (const bad of [
    '{}',
    '{',
    '<html/>',
    '<testsuite><testcase></testsuite>',
    '<!DOCTYPE h [<!ENTITY z "example">]><testsuite/>',
    '<testsuite failures="1"/>',
    '<testsuites><testsuite/></testsuites><testsuite/>',
    Buffer.from([255]),
    Buffer.alloc(4194305),
    { testResults: [{ status: 'other' }] },
    { testResults: [], success: false },
    { tests: [], summary: { failed: 2 } },
    { ...js, numFailedTests: 4 },
    {
      testResults: [
        { assertionResults: new Array(4097).fill({ status: 'failed', failureMessages: ['bad'] }) },
      ],
    },
  ])
    await assert.rejects(analyze(bad))
  await assert.rejects(analyze(js, { format: 'pytest' }))
  await assert.rejects(analyze(js, { format: 'invalid' }))
})

test('raw GitHub log markers are occurrences, not a test count; retain distinct expectation lines', async () => {
  const log = [
    '2026-12-21T12:00:00Z ##[error]expect(received).toMatch(expected)',
    'Expected: 3',
    '2026-12-21T12:01:00Z ##[error]expect(received).toMatch(expected)',
    'Expected: 3',
    '2026-12-21T12:02:00Z ##[error]expect(received).toMatch(expected)',
    'Expected: 4',
    '2026-12-21T12:03:00Z     manager_test.go:68: unexpected result: "" MCP server closed stdio: ',
    '2026-12-21T12:04:00Z Post job cleanup.',
  ].join('\r\n')
  const r = await analyze(log, { details: true })
  assert.equal(r.failedTests, null)
  assert.equal(r.failures, 4)
  assert.deepEqual(
    r.groups.map((g) => g.count),
    [2, 1, 1],
  )
  assert.equal(r.groups[2].category, 'Closed MCP stream')
  assert.ok(r.groups[2].variants[0].fields[0].endsWith(' '))
  assert.equal(r.locations[0].source, 'lines 1-2')
})

test('Jest retry annotations span blank lines; durations may vary but Expected patterns may not', async () => {
  const message = (ts, letter, duration) =>
    '2026-12-21T12:12:' +
    ts +
    'Z ##[error]expect(received).toMatch(expected)\r\n\r\nExpected pattern: ' +
    letter +
    '\r\nFAIL nested.spec\r\nTime:        ' +
    duration +
    ' s'
  const log = [message('05', 'a', '4.603'), message('06', 'a', '3.403'), message('07', 'b', '3.403')].join(
    '\r\n',
  )
  const r = await analyze(log, { details: true })
  assert.deepEqual(
    r.groups.map((g) => g.count),
    [2, 1],
  )
  assert.equal(r.locations[0].source, 'lines 1-5')
  assert.equal(r.groups[0].variants[0].fields[0], message('05', 'a', '4.603'))
  assert.deepEqual(
    r.groups[0].variants[0].variables.map((v) => v.value),
    ['2026-12-21T12:12:05Z', '4.603'],
  )
  assert.match(r.groups[1].variants[0].fields[0], /Expected pattern: b/)
})

for (const [name, data] of [
  ['Jest', { numTotalTests: 1, testResults: [] }],
  ['pytest', { summary: { total: 1, collected: 1 }, tests: [] }],
  ['JUnit', '<testsuite tests="1"/>'],
  ['pytest error totals', { summary: { total: 1, error: 1 }, tests: [{ outcome: 'passed', nodeid: 'x' }] }],
])
  test(name + ' does not interpret missing results as zero failures', async () => {
    await assert.rejects(analyze(data), /Invalid/)
  })

test('pytest preserves both a failed call and teardown even if the plugin reports only the final outcome', async () => {
  const phase = (longrepr) => ({ outcome: 'failed', longrepr })
  const data = {
    summary: { total: 1, error: 1 },
    tests: [
      {
        nodeid: 'dual.py::test_both',
        outcome: 'error',
        call: phase('assert 3 == 4'),
        teardown: phase('cleanup broke'),
      },
    ],
  }
  for (const value of [
    data,
    '<testsuite tests="1" errors="1" failures="1"><testcase name="t"><failure>assert 3 == 4</failure><error>cleanup broke</error></testcase></testsuite>',
    '<testsuite tests="1" errors="1" failures="1"><testcase name="t"><failure>assert 3 == 4</failure></testcase><testcase name="t"><error message="failed on teardown with exception">cleanup broke</error></testcase></testsuite>',
  ]) {
    const r = await analyze(value, { details: true })
    assert.deepEqual([r.failedTests, r.otherErrors, r.failures], [1, 1, 2])
    assert.match(JSON.stringify(r.groups), /assert 3 == 4/)
    assert.match(JSON.stringify(r.groups), /cleanup broke/)
  }
})

test('JUnit types distinguish equal text and a literal doctype in CDATA is only data', async () => {
  const xml =
    '<testsuite tests="2">' +
    ['AssertionError', 'TimeoutError']
      .map(
        (type) =>
          '<testcase><failure type="' +
          type +
          '" message="failed"><![CDATA[Expected <!DOCTYPE html>]]></failure></testcase>',
      )
      .join('') +
    '</testsuite>'
  const r = await analyze(xml, { details: true })
  assert.deepEqual([r.patterns, r.exactGroups], [2, 2])
  assert.match(JSON.stringify(r.groups), /Expected <!DOCTYPE html>/)
  await assert.rejects(analyze('<!DOCTYPE testsuite><testsuite/>'), /Invalid/)
})

test('CLI reads .fold and raw JSONL directly, filters successes and returns reusable original handles', async () => {
  const run = (...args) =>
    spawnSync(process.execPath, ['triage.mjs', ...args], { cwd: import.meta.dirname, encoding: 'utf8' })
  const result = run('ci', 'incident/workers.fold')
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.deepEqual(
    report.groups.map((g) => g.count),
    [99, 1],
  )
  const id = report.groups[1].variants[0].ids[0]
  assert.equal(id, '84f6dd7c731c41c6:30')
  const original =
    readFileSync(new URL('./incident/workers.jsonl', import.meta.url), 'utf8').split('\n')[29] + '\n'
  assert.equal(run('get', 'incident/workers.jsonl', id).stdout, original)
  const event = { pid: 2, exit_code: 0, command: 'test', stderr: 'warning' }
  assert.equal((await analyze(event)).failures, 0)
  assert.equal(
    (await analyze([event, { ...event, exit_code: 1 }].map((e) => JSON.stringify(e)).join('\r\n'))).failures,
    1,
  )
  assert.equal(run('ci', 'incident/workers.fold', '--format', 'bad').status, 2)
})

test('explicit JSON format emits one compact object per group with reusable IDs', () => {
  const run = (...args) => spawnSync(process.execPath, ['triage.mjs', ...args], { cwd: import.meta.dirname, encoding: 'utf8' });
  const original = run('ci', 'incident/workers.fold');
  const compact = run('ci', 'incident/workers.fold', '--format', 'json');
  assert.equal(compact.status, 0, compact.stderr);
  assert.equal(compact.stderr, '');
  const groups = JSON.parse(compact.stdout);
  assert.ok(Array.isArray(groups));
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(group => group.count), JSON.parse(original.stdout).groups.map(group => group.count));
  assert.deepEqual(groups.map(group => group.ids.length), [99, 1]);
  assert.equal(groups[1].ids[0], '84f6dd7c731c41c6:30');
  assert.equal(new Set(groups.flatMap(group => group.ids)).size, 100);
  assert.ok(groups.every(group => group.key === group.ids[0]));
  for (const group of groups) if (group.firstDifferingEvent !== null) assert.ok(group.ids.includes(group.firstDifferingEvent));
});

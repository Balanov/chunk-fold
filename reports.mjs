import { createHash } from 'node:crypto'
import { stripVTControlCharacters } from 'node:util'
import { parseEvents } from './decision.mjs'
import { unpack } from './fold.mjs'
import { readJUnit } from './junit.mjs'
import { patternGroups } from './patterns.mjs'

const formats = ['auto', 'vitest', 'jest', 'pytest', 'junit', 'log', 'jsonl']
const stamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z /
const strings = (a) => Array.isArray(a) && a.every((s) => typeof s === 'string')
const check = (ok) => {
  if (!ok) throw Error('Invalid or incomplete CI report')
}

function readJS(report, add) {
  check(Array.isArray(report?.testResults))
  let failures = 0,
    suiteErrors = 0,
    total = 0
  for (const [i, suite] of report.testResults.entries()) {
    const source = '/testResults/' + i
    check(Array.isArray(suite?.assertionResults))
    total += suite.assertionResults.length
    const before = failures
    for (const [n, test] of suite.assertionResults.entries()) {
      if (['passed', 'pending', 'skipped', 'todo', 'disabled', 'focused'].includes(test?.status)) continue
      check(test?.status === 'failed')
      const name = test.fullName ?? test.title
      const messages = test.failureMessages ?? []
      check(strings(messages))
      add('test', name, source + '/assertionResults/' + n, messages.some(Boolean) ? messages : [name])
      failures++
    }
    if (suite.status === 'failed' && before === failures) {
      add('error', suite.name, source, [suite.message || suite.name])
      suiteErrors++
    }
  }
  if (report.numTotalTests !== undefined) check(report.numTotalTests === total)
  if (report.numFailedTests !== undefined) check(report.numFailedTests === failures)
  if (report.success === false || report.numFailedTestSuites > 0) check(failures + suiteErrors > 0)
}

function readPytest(report, add) {
  check(Array.isArray(report?.tests) && report.summary && typeof report.summary === 'object')
  const { summary, tests } = report
  if (summary.total !== undefined) check(summary.total === tests.length)
  // pytest-json-report aggregates the final outcome, which can be an error even
  // when the same case already had a failed assertion in the call phase.
  for (const key of ['failed', 'error']) {
    if (summary[key] !== undefined) check(summary[key] === tests.filter((t) => t?.outcome === key).length)
  }
  let records = 0
  for (const [i, test] of tests.entries()) {
    check(['passed', 'skipped', 'xfailed', 'xpassed', 'failed', 'error', 'rerun'].includes(test?.outcome))
    const failures = [],
      errors = []
    for (const name of ['setup', 'call', 'teardown']) {
      const phase = test[name]
      if (!['failed', 'error'].includes(phase?.outcome)) continue
      const target = name === 'call' && phase.outcome === 'failed' ? failures : errors
      target.push(name, phase.crash?.message ?? '', phase.longrepr ?? '')
    }
    if (test.outcome === 'failed' && !failures.length) failures.push(test.longrepr || test.nodeid)
    if (test.outcome === 'error' && !errors.length) errors.push(test.longrepr || test.nodeid)
    for (const [kind, fields] of [
      ['test', failures],
      ['error', errors],
    ]) {
      if (!fields.length) continue
      add(kind, test.nodeid, '/tests/' + i, fields)
      records++
    }
  }
  check(report.collectors === undefined || Array.isArray(report.collectors))
  for (const [i, c] of (report.collectors ?? []).entries()) {
    if (c?.outcome !== 'failed') continue
    add('error', c.nodeid, '/collectors/' + i, [c.longrepr || c.nodeid])
    records++
  }
  if (report.exitcode > 0) check(records > 0)
}

// A marker may be a retry or a downstream consequence. Do not infer a test count.
function readLog(text, add) {
  const lines = text.split(/(?<=\n)|(?<=\r)(?!\n)/)
  if (lines.at(-1) === '') lines.pop()
  let recognized = false
  const hasStamps = stamp.test(lines[0])
  for (let i = 0; i < lines.length; i++) {
    const line = stripVTControlCharacters(lines[i].replace(stamp, ''))
    const annotation = line.startsWith('##[error]')
    if (
      !annotation &&
      !/^(?:\s*--- FAIL: |\s*\S+\.go:\d+: |E\s+(?:[\w.]+Error:|assert )|FAILED |\s*FAIL\s+\S|\s*(?:[\w.]*Error|Exception): )/.test(
        line,
      )
    )
      continue
    recognized = true
    const first = i
    if (annotation && hasStamps) while (i + 1 < lines.length && !stamp.test(lines[i + 1])) i++
    add('diagnostic', undefined, 'lines ' + (first + 1) + '-' + (i + 1), [
      lines
        .slice(first, i + 1)
        .join('')
        .replace(/(?:\r\n|[\n\r])$/, ''),
    ])
  }
  if (!recognized) throw Error('No supported error markers. Use a structured report for test counts.')
}

export function analyzeCI(bytes, { format = 'auto', details = false } = {}) {
  if (!formats.includes(format)) throw Error('Unsupported CI format')
  const data = unpack(bytes)
  const text = data.toString('utf8').replace(/^\ufeff/, '')
  const namespace = createHash('sha256').update(data).digest('hex').slice(0, 16)
  let json
  if (format === 'auto' && text.trimStart().startsWith('<')) format = 'junit'
  if (format === 'auto' && !text.trimStart().startsWith('{')) format = 'log'
  if (!['log', 'junit', 'jsonl'].includes(format)) {
    try {
      json = JSON.parse(text)
    } catch {
      if (format !== 'auto') throw Error('Invalid JSON report')
      format = 'jsonl'
    }
    if (format === 'auto') {
      if (Array.isArray(json?.testResults)) format = 'jest-compatible'
      else if (Array.isArray(json?.tests) && json.summary) format = 'pytest'
      else format = 'jsonl'
    }
  }
  const events = [],
    locations = []
  function add(
    kind,
    name,
    source,
    messages,
    number = events.length + 1,
    row = { command: format, exit_code: null },
  ) {
    if (events.length >= 4096) throw Error('At most 4096 failing records')
    check((name === undefined || typeof name === 'string') && (!messages || strings(messages)))
    const id = namespace + ':' + number
    events.push({ id, kind, row, messages })
    if (details) locations.push({ id, name, source })
  }
  if (format === 'jsonl') {
    for (const [i, { row }] of parseEvents(data).entries()) {
      if (row.exit_code !== 0) add('event', undefined, 'line ' + (i + 1), undefined, i + 1, row)
    }
  } else if (format === 'log') readLog(text, add)
  else if (format === 'junit') readJUnit(text, add)
  else if (format === 'pytest') readPytest(json, add)
  else readJS(json, add)
  const groups = patternGroups(events, details)
  const tests = !['log', 'jsonl'].includes(format)
  return {
    format,
    failures: events.length,
    failedTests: tests ? events.filter((e) => e.kind === 'test').length : null,
    otherErrors: tests ? events.filter((e) => e.kind === 'error').length : null,
    exactGroups: groups.reduce((n, g) => n + g.exactVariants, 0),
    patterns: groups.length,
    groups,
    ...(details ? { locations } : {}),
  }
}

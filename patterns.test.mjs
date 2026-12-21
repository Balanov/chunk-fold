import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { batchInfo, respond } from './agent.mjs'
import { pack } from './fold.mjs'

const rows = (messages) => messages.map((stderr, i) => ({ command: 'run', pid: i + 3, exit_code: 1, stderr }))
const input = (rows) => Buffer.from('\ufeff' + rows.map((x) => JSON.stringify(x)).join('\r\n'))
const group = async (events, details = false) => {
  const { patternGroups } = await import('./patterns.mjs')
  return patternGroups(events, details)
}

test('tagged run IDs, PIDs and timestamp prefixes are slots, not discarded diagnostics', async () => {
  const first = '2026-10-01T10:30:51.001Z run-001 PID: 12 upstream timeout: request_id=123\r\n'
  const next = '2026-10-02T10:30:51.002Z run-002 PID: 34 upstream timeout: request_id=456\r\n'
  const raw = input(rows([first, next, first, 'no such module']))
  const batch = batchInfo(raw)
  assert.deepEqual(
    batch.groups.map((g) => g.members.length),
    [2, 1, 1],
  )
  const g = await group(batch.events, true)
  assert.deepEqual(
    g.map((s) => [s.count, s.exactVariants]),
    [
      [3, 2],
      [1, 1],
    ],
  )
  assert.equal(g[0].category, 'Timeout')
  assert.deepEqual(g[0].variants[0].ids, [batch.namespace + ':1', batch.namespace + ':3'])
  assert.deepEqual(g[0].variants[1].fields, ['', next])
  assert.deepEqual(
    g[0].variants[1].variables.map((v) => v.value),
    ['2026-10-02T10:30:51.002Z', '002', '34', '456'],
  )
  const original = Buffer.from(
    batch.events.map(({ id }) => respond(batch, { name: 'read_event', id }).record).join(''),
  )
  assert.ok(original.equals(raw))
  assert.doesNotMatch(JSON.stringify(await group(batch.events)), /456|upstream|no such module|PID:/)
})

test('codes, expected values, literal placeholders, whitespace, commands and streams stay distinct', async () => {
  const list = rows([
    'HTTP 401',
    'HTTP 403',
    'expected 1, got 2',
    'expected 1, got 3',
    'run-123 f',
    'run-<id> f',
    'run-234 f ',
    'run-345 f',
    'run-456 f',
    'run-789 f',
    'run-555 f',
  ])
  list[7].exit_code = 2
  list[8].command = 'other'
  list[9].stdout = 'important'
  const g = await group(batchInfo(input(list)).events)
  assert.deepEqual(
    g.map((s) => s.count),
    [2, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  )
})

test('100 changed run prefixes produce two candidates; references still retrieve every raw record', async () => {
  const captured = batchInfo(readFileSync(new URL('./incident/workers.jsonl', import.meta.url)))
  const tagged = input(
    captured.events.map(({ row }, i) => ({
      ...row,
      stderr: 'run-' + String(i + 1).padStart(3, '0') + ' ' + row.stderr,
    })),
  )
  const batch = batchInfo(pack(tagged).data)
  assert.equal(batch.groups.length, 100)
  const g = await group(batch.events)
  assert.deepEqual(
    g.map((p) => [p.count, p.exactVariants]),
    [
      [99, 99],
      [1, 1],
    ],
  )
  assert.deepEqual(g[1].variants[0].ids, [batch.namespace + ':30'])
  assert.equal(new Set(g.flatMap((s) => s.variants.flatMap((v) => v.ids))).size, 100)
  assert.ok(
    Buffer.from(
      batch.events.map(({ id }) => respond(batch, { name: 'read_event', id }).record).join(''),
    ).equals(tagged),
  )
})

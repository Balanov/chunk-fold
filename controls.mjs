import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { buildIndex, measureOne, requestFor, respond, wire } from './agent.mjs'
import { tokens } from './fold.mjs'

const read = (name) => readFileSync(new URL('./incident/' + name, import.meta.url))
// A smaller, lossy baseline: only PID, exit code and the first stderr line for every import.
export function firstLineCost(index) {
  const firstLines = index.events
    .map(({ row }) => row.pid + ' ' + row.exit_code + ' ' + row.stderr.split('\n')[0] + '\n')
    .join('')
  return tokens(firstLines)
}
export function checkPositions() {
  const proof = JSON.parse(read('proof.json'))
  const raw = read('workers.jsonl')
  const index = buildIndex(raw)
  const rows = index.events.map((e) => e.record)
  const actual = rows.find((r) => JSON.parse(r).stderr.includes('NOT NULL constraint failed: users.email'))
  const normal = rows.filter((r) => JSON.parse(r).stderr.includes('UNIQUE constraint failed: users.email'))
  assert.equal(normal.length, 99)
  assert.equal(rows.length, 100)
  assert.ok(actual)
  // Reorder the real records, not just the visible labels. Remap previously verified console scores by exact log.
  const lookup = new Map(index.groups.map((g, i) => [g.first.row.stderr, proof.consoleNN[i]]))
  const sizes = []
  for (let at = 0; at < 100; at++) {
    const order = normal.slice(at % 99).concat(normal.slice(0, at % 99))
    order.splice(at, 0, actual)
    const ix = buildIndex(Buffer.from(order.join('')), (texts) => texts.map((t) => lookup.get(t)))
    const answer = measureOne(ix)
    assert.equal(answer.response.record, actual)
    assert.equal(answer.request.id, ix.namespace + ':' + (at + 1))
    sizes.push(answer.tokens.total)
  }
  const negativeControls = []
  for (const [name, sample] of [
    ['all identical errors', normal],
    ['two uncommon errors', [...normal, actual, actual]],
    [
      'every message unique',
      rows.map((r, i) => {
        const row = JSON.parse(r)
        row.stderr = 'worker ' + i + '\n' + row.stderr
        return wire(row)
      }),
    ],
  ]) {
    const batch = buildIndex(Buffer.from(sample.join('')))
    const req = requestFor(batch.summary)
    assert.equal(req, null)
    negativeControls.push({ name, events: sample.length, groups: batch.groups.length, reads: req ? 1 : 0 })
  }
  const firstLinesOnlyTokens = firstLineCost(index)
  const rawCost = tokens(raw.toString())
  const middle = index.events.length / 2
  const unrelated = buildIndex(Buffer.from(rows.slice(0, middle).join('')))
  assert.throws(() => respond(unrelated, proof.run.request))
  return {
    exactRecoveries: sizes.length,
    permutationUnit: 'one controlled batch, 100 different positions, not 100 independent incidents',
    uniquePidCount: new Set(index.events.map((x) => x.row.pid)).size,
    exchangeTokenRange: [Math.min(...sizes), Math.max(...sizes)],
    negativeControls,
    firstLinesOnlyTokens,
    rawCost,
    staleIdRejected: true,
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(checkPositions(), null, 2))

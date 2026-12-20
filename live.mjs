// Reproducible local load: three fixed Node children parse the same deliberately invalid JSON.
// No shell, no user commands. The two exit statuses are selected by this fixture, not inferred.
import { spawnSync } from 'node:child_process'
import { pack, unpack } from './fold.mjs'
import { predictRows } from './verdict.mjs'
import assert from 'node:assert/strict'

const child = [
  'function parseRecord(value) { return JSON.parse(value) }',
  'function consume(value) { return parseRecord(value) }',
  'function handleJob() { return consume("{not-json}") }',
  'try { handleJob() } catch (error) {',
  '  console.error(error.stack)',
  '  process.exitCode = Number(process.argv[1])',
  '}',
].join('\n')
const events = [],
  rows = [],
  logs = []
for (const code of [1, 2, 1]) {
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
  const run = spawnSync(process.execPath, ['-e', child, String(code)], {
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(run.error)
  assert.equal(run.status, code)
  assert.match(run.stderr, /SyntaxError/)
  const event = { pid: run.pid, exit_code: run.status }
  events.push(event)
  logs.push('PID "' + run.pid + '" ended with code "' + run.status + '"\n' + run.stderr)
  rows.push(
    JSON.stringify({ ...event, command: 'node -e parseRecord', stdout: run.stdout, stderr: run.stderr }),
  )
}
const input = Buffer.from(logs.join(''))
const output = pack(input)
const restored = unpack(output.data)
const batch = Buffer.from(rows.join('\n') + '\n')
const encoded = pack(batch)
const first = predictRows(batch.toString())
const second = predictRows(unpack(encoded.data).toString())
assert.deepEqual(first, second)
assert.ok(input.equals(restored))
assert.ok(output.folded && encoded.folded, 'No repetition detected in the controlled failure')
const report = {
  events,
  tokens: [output.before, output.after],
  bytes: [input.length, output.data.length],
  blocks: output.blocks,
  references: output.references,
  exact: true,
  samePredictions: true,
  verdictJSONLTokens: [encoded.before, encoded.after],
  labels: first.map((r) => r.label),
  original: input.toString(),
  compact: output.data.toString(),
}
console.log(JSON.stringify(report, null, 2))

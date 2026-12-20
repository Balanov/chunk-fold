import { casebook, isolatedWorker } from './casebook.mjs'
// Optional: generate a fresh isolated incident. The run never uses any caller-supplied SQL or command text.
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { randomInt } from 'node:crypto'
import assert from 'node:assert/strict'
import { buildIndex, measureOne } from './agent.mjs'
import { pack, unpack } from './fold.mjs'
import { predictRows } from './verdict.mjs'
import { consoleClassifier } from './console-bridge.mjs'
const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    console: { type: 'string' },
    python: { type: 'string' },
    at: { type: 'string' },
    case: { type: 'string', default: 'sqlite' },
  },
})
const spec = casebook.find((c) => c.key === values.case)
if (!spec) throw Error('Choose --case ' + casebook.map((c) => c.key).join('|'))
const number = values.at === undefined ? randomInt(1, 101) : Number(values.at)
if (
  !values.out ||
  !Number.isInteger(number) ||
  number < 1 ||
  number > 100 ||
  (values.python && !values.console)
)
  throw Error('node capture.mjs --out NEW_DIR [--at 1..100] [--console REPO --python PYTHON]')
const worker = spec.code
  ? isolatedWorker(spec)
  : [
      "const { DatabaseSync } = require('node:sqlite')",
      "const db = new DatabaseSync(':memory:')",
      "db.exec('CREATE TABLE users (email TEXT NOT NULL UNIQUE)')",
      "const insert = db.prepare('INSERT INTO users (email) VALUES (?)')",
      "insert.run('example@local.invalid')",
      'function insertUser(row) { insert.run(row.email) }',
      'function importBatch(rows) { for (const row of rows) insertUser(row) }',
      'function main() {',
      "  const email = process.env.NULL_FIELD === 'yes' ? null : 'example@local.invalid'",
      '  importBatch([{email}])',
      '}',
      'try { main() } catch (e) { console.error(e.stack); process.exitCode = 1 } finally { db.close() }',
    ].join('\n')
const dir = values.out
mkdirSync(dir)
const rows = []
for (let n = 1; n <= 100; n++) {
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
  env[spec.code ? 'RARE' : 'NULL_FIELD'] = n === number ? 'yes' : 'no'
  const child = spawnSync(process.execPath, ['--no-warnings', '-'], {
    env,
    windowsHide: true,
    timeout: 6000,
    encoding: 'utf8',
    input: worker,
  })
  assert.ifError(child.error)
  assert.equal(child.status, 1)
  assert.ok(
    child.stderr.includes(spec.markers[n === number ? 1 : 0]),
    'Unexpected ' + spec.key + ' result: ' + n,
  )
  assert.ok(!child.stderr.includes(process.cwd()), 'Workspace path detected')
  rows.push(
    JSON.stringify({
      pid: child.pid,
      command: 'node --no-warnings -',
      exit_code: child.status,
      stdout: child.stdout,
      stderr: child.stderr,
    }) + '\n',
  )
}
const raw = Buffer.from(rows.join(''))
const compressed = pack(raw)
assert.ok(raw.equals(unpack(compressed.data)))
const classify = values.console ? consoleClassifier(values.console, values.python) : null
const index = buildIndex(compressed.data, classify)
const run = measureOne(index)
assert.equal(run.status, 'fetched')
assert.deepEqual(
  run.summary.groups.map((g) => g.count),
  [1, 99],
)
assert.equal(run.response.record, rows[number - 1])
assert.ok(JSON.parse(run.response.record).stderr.includes(spec.markers[1]))
// Check cached predictions against classifying all events, without reusing the cache.
const fullVerdict = predictRows(raw.toString())
const fullConsole = classify?.(index.events.map((e) => e.row.stderr))
index.groups.forEach((g, i) => {
  for (const j of g.members) {
    assert.deepEqual(fullVerdict[j], index.verdict[i])
    if (classify) assert.deepEqual(fullConsole[j], index.neural[i])
  }
})
const proof = {
  namespace: index.namespace,
  version: 1,
  node: process.version,
  platform: process.platform,
  scenario: spec.story,
  control: {
    rareOrdinal: number,
    exit: 1,
    match: run.response.record === rows[number - 1],
    processes: rows.length,
  },
  lossless: {
    tokens: compressed.after,
    rawBytes: raw.length,
    bytes: compressed.data.length,
    blocks: compressed.blocks,
    byteExact: true,
  },
  inference: {
    uniqueInputs: index.groups.length,
    verdictEquivalent: fullVerdict.length,
    consoleEquivalent: fullConsole?.length ?? 0,
  },
  groupOrdinals: index.groups.map((g) => g.members.map((n) => n + 1)),
  verdict: index.verdict,
  consoleNN: index.neural ?? null,
  run,
}
// Store each distinct output once; reject this representation unless it reconstructs every original byte.
const outputs = index.groups.map((g) => g.first.row.stderr)
const events = index.events.map(({ row }) => [row.pid, outputs.indexOf(row.stderr)])
const replay = { outputs, events, proof }
assert.equal(
  events
    .map(
      ([pid, i]) =>
        JSON.stringify({
          pid,
          command: 'node --no-warnings -',
          exit_code: 1,
          stdout: '',
          stderr: outputs[i],
        }) + '\n',
    )
    .join(''),
  raw.toString(),
)
for (const [file, content] of [
  ['replay.json', JSON.stringify(replay, null, 2) + '\n'],
  ['workers.jsonl', raw],
  ['workers.fold', compressed.data],
  ['proof.json', JSON.stringify(proof, null, 2) + '\n'],
]) {
  writeFileSync(join(dir, file), content, { flag: 'wx', mode: 0o600 })
}
console.log(
  JSON.stringify({
    id: run.response.id,
    pid: JSON.parse(run.response.record).pid,
    ...proof.control,
    lossless: proof.lossless,
    inference: proof.inference,
    tokens: run.tokens,
    groups: run.summary.groups,
  }),
)

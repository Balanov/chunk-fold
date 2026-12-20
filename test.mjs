import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pack, unpack, tokens } from './fold.mjs'
import { predictRows } from './verdict.mjs'

const shared = Array.from({ length: 13 }, (_, i) => '  at queue.flush (src/worker-' + i + '.ts:113:17)').join(
  '\n',
)
const input = [
  'PID "4312" ended with code "1"',
  shared,
  'note: four seconds later',
  'PID "5920" ended with code "137"',
  shared,
  'PID "6118" ended with code "1"',
  shared,
  'only here: ETIMEDOUT',
].join('\n')
const raw = (s) => Buffer.from(s, 'utf8')

function same(text, mustFold = true) {
  const encoded = pack(raw(text))
  assert.ok(encoded.data.length <= raw(text).length)
  assert.ok(tokens(encoded.data.toString()) <= tokens(text))
  if (mustFold) assert.ok(encoded.folded, 'expected a real repeated block')
  assert.deepEqual(unpack(encoded.data), raw(text))
  return encoded
}

test('one real definition, three visible PID/exit pairs, unique tail kept', () => {
  const { data, blocks } = same(input)
  assert.equal(blocks, 1)
  const s = data.toString()
  assert.equal(s.split(shared).length, 2)
  for (const [pid, code] of [
    ['4312', '1'],
    ['5920', '137'],
    ['6118', '1'],
  ])
    assert.ok(s.includes('PID "' + pid + '" ended with code "' + code + '"'))
  assert.ok(s.includes('only here: ETIMEDOUT'))
  assert.deepEqual(pack(raw(input)).data, data)
})
test('the shared stack wins over a longer match limited to two of three crashes', () => {
  const log = readFileSync(new URL('./examples/crash.log', import.meta.url), 'utf8')
  const result = same(log)
  assert.equal(result.references, 3)
  assert.equal(result.blocks, 1)
  const body = result.data.toString().split('\n---\n')[1]
  assert.equal(body.split('@{1}').length, 4)
  assert.equal(body.split('volume A').length, 3)
  assert.equal(body.split('volume B').length, 2)
  assert.ok(!body.includes('at Storage.writeBatch'))
})
test('one character distinguishes neighboring crashes; no fuzzy replacement', () => {
  const s = shared + '\nresult=4\n' + shared + '\nresult=7\n' + shared + '\nresult=4\n'
  const folded = same(s).data.toString()
  assert.ok(folded.includes('result=7'))
  assert.ok(folded.includes('result=4'))
})
test('preserves native CRLF, UTF-8 BOM, tabs, Unicode, blank lines and literal refs', () => {
  const block = 'сбой 😺\r\n' + shared.replaceAll('\n', '\r\n') + '\r\n'
  same('\uFEFF@{1} @1{2}\r\n' + block + 'вчера\n\n	' + '\n' + block + 'сегодня\r' + block + 'no newline')
  same('a\n' + shared + '\nb\n' + shared + '\nc\n' + shared)
  same('literal <|endoftext|>\n' + input)
})
test('no gain: empty, unique or short text passes through byte for byte', () => {
  for (const s of [
    '',
    'a\na\n',
    'unique log with one failure',
    shared,
    'x'.repeat(120) + '\n' + 'x'.repeat(120) + '\n',
  ]) {
    const r = same(s, false)
    assert.equal(r.folded, false)
    assert.deepEqual(r.data, raw(s))
  }
})
test('corruption, out of range refs and double-packing are rejected', () => {
  const encoded = same(input).data
  const corrupted = encoded.toString().replace('ETIMEDOUT', 'EXIMEDOUT')
  assert.throws(() => unpack(raw(corrupted)))
  assert.throws(() => unpack(encoded.subarray(0, encoded.length - 1)))
  assert.throws(() => unpack(raw(encoded.toString().replace('@{1}\nPID', '@{9}\nPID'))))
  assert.throws(() => pack(encoded))
  assert.throws(() => pack(Buffer.from([0xc3, 0x28])))
})
test('restores JSONL with escaped newlines, preserves every Verdict prediction', () => {
  const rows = [1, 137, 2, 8].map((code, i) =>
    JSON.stringify({
      pid: 700 + i,
      command: 'node worker.js',
      exit_code: code,
      stdout: '',
      stderr: shared + '\n' + i,
    }),
  )
  const r = same(rows.join('\r\n') + '\r\n')
  const expected = predictRows(rows.join('\n'))
  assert.equal(expected.length, 4)
  assert.ok(expected.every((x) => x.advisory && typeof x.confidence === 'number' && x.probabilities))
  assert.deepEqual(predictRows(unpack(r.data).toString()), expected)
  assert.throws(() => predictRows('{"command":"test"}'))
})
test('unmodified Verdict browser fixture remains usable', () => {
  assert.equal(
    predictRows(
      '{"command":"mvn test","exit_code":0,"stdout":"[INFO] BUILD SUCCESS\\nTests run: 8, Failures: 0"}',
    )[0].label,
    'success',
  )
})
test('independent CLI processes round trip without a sidecar and reject a broken packet', () => {
  const run = (cmd, data) =>
    spawnSync(process.execPath, ['chunks.mjs', cmd, '-'], {
      cwd: import.meta.dirname,
      input: data,
      timeout: 15000,
    })
  const a = run('pack', raw(input))
  assert.equal(a.status, 0, a.stderr.toString())
  assert.ok(a.stdout.length < raw(input).length)
  const b = run('unpack', a.stdout)
  assert.equal(b.status, 0, b.stderr.toString())
  assert.deepEqual(b.stdout, raw(input))
  const bad = run('unpack', a.stdout.subarray(0, -3))
  assert.notEqual(bad.status, 0)
  assert.equal(bad.stdout.length, 0)
})
test('three real local processes keep their own PID, exit code and diagnostic after a shared stack is factored out', () => {
  const r = spawnSync(process.execPath, ['live.mjs'], {
    cwd: import.meta.dirname,
    timeout: 20000,
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stderr)
  const x = JSON.parse(r.stdout)
  assert.deepEqual(
    x.events.map((e) => e.exit_code),
    [1, 2, 1],
  )
  assert.ok(x.events.every((e) => Number.isInteger(e.pid) && e.pid > 0))
  assert.ok(x.tokens[1] < x.tokens[0])
  assert.equal(x.exact, true)
  assert.equal(x.samePredictions, true)
  assert.match(x.compact, /SyntaxError/)
  for (const e of x.events)
    assert.ok(x.compact.includes('PID "' + e.pid + '" ended with code "' + e.exit_code + '"'))
})

test('the archived process capture and all shipped packets replay exactly', () => {
  for (const [name, extension] of [
    ['live', 'log'],
    ['crash', 'log'],
    ['verdict', 'jsonl'],
  ]) {
    const raw = readFileSync(new URL('./examples/' + name + '.' + extension, import.meta.url))
    const encoded = readFileSync(new URL('./examples/' + name + '.fold', import.meta.url))
    assert.ok(encoded.length < raw.length)
    assert.deepEqual(unpack(encoded), raw)
    assert.deepEqual(pack(raw).data, encoded)
  }
})

test('deterministic mixed multilingual and marker inputs restore exactly', () => {
  let seed = 1294
  const pick = (n) => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n
  const atoms = [
    '',
    shared,
    '@{9}',
    '@1{1}',
    '☂️',
    '异常',
    'disk full',
    'строка',
    '  ',
    '[error]',
    String.fromCharCode(0),
  ]
  const ends = ['\r', '\n', '\r\n', '\\n', '\\r\\n']
  for (let i = 0; i < 160; i++) {
    const lines = Array.from(
      { length: 1 + pick(24) },
      () => atoms[pick(atoms.length)] + ends[pick(ends.length)],
    ).join('')
    same(lines, false)
  }
})

test('two independent repeated blocks work even when separated by unrelated content', () => {
  const other = shared.replaceAll('queue.flush', 'file.open')
  const r = same([shared, 'a', other, 'b', shared, 'c', other, 'end'].join('\n'))
  assert.equal(r.blocks, 2)
})

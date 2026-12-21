import { readFileSync, writeFileSync } from 'node:fs'
import { Script } from 'node:vm'
import assert from 'node:assert/strict'
import { casebook } from './casebook.mjs'
import { openCase } from './web/rounds.mjs'
import { firstLineCost, checkPositions } from './controls.mjs'
import { buildIndex, measureOne } from './agent.mjs'
import { pack } from './fold.mjs'
import { discovery } from './web/discovery.mjs'
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const raw = read('./incident/workers.jsonl'),
  proof = JSON.parse(read('./incident/proof.json'))
const checks = checkPositions()
const control = JSON.parse(read('./results/measurements.json')).groups['console-files']
assert.equal(control.files, 49)
assert.equal(control.packed, 0)
const ix = buildIndex(Buffer.from(raw), () => proof.consoleNN)
assert.equal(ix.namespace, proof.namespace)
assert.deepEqual(ix.verdict, proof.verdict)
assert.deepEqual(measureOne(ix), proof.run)
const packet = pack(Buffer.from(raw))
assert.deepEqual(packet.data, readFileSync(new URL('./incident/workers.fold', import.meta.url)))
assert.equal(packet.after, proof.lossless.tokens)
assert.equal(packet.data.length, proof.lossless.bytes)
assert.equal(Buffer.byteLength(raw), proof.lossless.rawBytes)
assert.equal(checks.uniquePidCount, 100)
assert.equal(proof.inference.verdictEquivalent, 100)
assert.equal(ix.events.length, 100)
assert.ok(proof.consoleNN && proof.inference.consoleEquivalent === 100)
assert.deepEqual(
  ix.summary.groups.map((g) => g.count),
  [1, 99],
)
const css = read('./web/style.css')
  .replace('FACE_SANS', read('./web/outfit.woff2.b64').trim())
  .replace('FACE_MONO', read('./web/jetbrains-mono.woff2.b64').trim())
const code =
  read('./decision.mjs').replace(/^export /gm, '') +
  '\n' +
  read('./web/rounds.mjs')
    .replace(/^import .*$/m, '')
    .replace(/^export /gm, '') +
  '\n' +
  read('./web/replay.js') +
  '\n' +
  read('./web/local.js')
new Script(code)
// Derive this illustration from the checked three-entry fixture, not from the SQLite replay.
const crash = read('./examples/crash.log')
const shared = pack(Buffer.from(crash))
const encoded = shared.data.toString('utf8')
assert.equal(encoded, read('./examples/crash.fold'))
assert.equal(shared.blocks, 1)
assert.equal(shared.references, 3)
const [dictionary, body] = encoded.split('\n---\n')
const [, descriptor, ...lines] = dictionary.split('\n')
const tag = descriptor.split(' ')[0]
const entries = body
  .trimEnd()
  .split('\n')
  .reduce((rows, line, i, all) => {
    if (i % 3 === 0) {
      assert.equal(all[i + 1], tag)
      assert.ok(all[i + 2].startsWith('cause: '))
      rows.push({
        header: line,
        exit: Number(line.split('ended with code "')[1].split('"')[0]),
        cause: all[i + 2].slice(7),
      })
    }
    return rows
  }, [])
const foldExample = {
  tag,
  stack: lines.join('\n'),
  entries,
  bytes: [Buffer.byteLength(crash), shared.data.length],
}
// Verify every replay against the original exchange before publishing it. Keep the CLI benchmark intact.
const cases = casebook.map(({ code, at, markers, ...display }) => {
  const recording =
    display.key === 'sqlite' ? { raw, proof } : JSON.parse(read('./incident/' + display.key + '.json'))
  const row = { ...display, ...recording }
  const round = openCase(row)
  const buf = Buffer.from(round.raw)
  const ix = buildIndex(buf, () => recording.proof.consoleNN)
  assert.equal(ix.namespace, recording.proof.namespace)
  assert.deepEqual(ix.verdict, recording.proof.verdict)
  assert.deepEqual(measureOne(ix), recording.proof.run)
  assert.deepEqual(
    ix.summary.groups.map((g) => g.count),
    [1, 99],
  )
  assert.equal(round.outlier + 1, at)
  assert.ok(round.items[round.outlier].row.stderr.includes(markers[1]))
  assert.equal(round.items.filter((e) => e.row.stderr.includes(markers[0])).length, 99)
  assert.equal(pack(buf).after, recording.proof.lossless.tokens)
  assert.ok(
    recording.proof.inference.consoleEquivalent === 100 &&
      recording.proof.inference.verdictEquivalent === 100,
  )
  return { ...row, firstLines: firstLineCost(ix) }
})
const data = JSON.stringify({
  cases,
  foldExample,
  raw,
  proof,
  checks,
  licenses: { Outfit: read('./web/outfit.OFL'), 'JetBrains Mono': read('./web/jetbrains-mono.OFL') },
}).replaceAll('<', '\\u003c')
// Reuse the demo's bundled fonts and preserve both font licenses in the standalone report.
const faces = css.slice(0, css.indexOf(':root'))
const licenses = ['outfit', 'jetbrains-mono'].map((name) => read('./web/' + name + '.OFL')).join('\n')
const report = discovery(
  cases,
  checks,
  read('./web/results.html'),
  faces + read('./web/results.css') + '\n/*\n' + licenses + '\n*/',
)
const html = read('./web/page.html')
  .replace('<!--SQLITE_EVIDENCE-->', () => report.sqlite)
  .replace('/*STYLES*/', () => css)
  .replace('DATA_JSON', () => data)
  .replace('/*APP*/', () => code)
for (const [path, content] of [
  ['100-failures.html', html],
  ['results/index.html', report.html],
  ['results/cases.json', report.json],
  ['llms.txt', report.guide],
  ['sitemap.xml', report.sitemap],
])
  writeFileSync(new URL(path, import.meta.url), content)
writeFileSync(new URL('./incident/controls.json', import.meta.url), JSON.stringify(checks, null, 2) + '\n')
console.log('Replay built: ' + Buffer.byteLength(html) + ' bytes; ' + checks.exactRecoveries + ' positions.')

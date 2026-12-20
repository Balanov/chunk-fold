import { readFileSync, writeFileSync } from 'node:fs'
import { Script } from 'node:vm'
import assert from 'node:assert/strict'
import { checkPositions } from './controls.mjs'
import { buildIndex, measureOne } from './agent.mjs'
import { pack } from './fold.mjs'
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
  read('./web/replay.js') +
  '\n' +
  read('./web/local.js')
new Script(code)
const data = JSON.stringify({
  raw,
  proof,
  checks,
  licenses: { Outfit: read('./web/outfit.OFL'), 'JetBrains Mono': read('./web/jetbrains-mono.OFL') },
}).replaceAll('<', '\\u003c')
const html = read('./web/page.html')
  .replace('/*STYLES*/', () => css)
  .replace('DATA_JSON', () => data)
  .replace('/*APP*/', () => code)
writeFileSync(new URL('./100-failures.html', import.meta.url), html)
writeFileSync(new URL('./incident/controls.json', import.meta.url), JSON.stringify(checks, null, 2) + '\n')
console.log('Replay built: ' + Buffer.byteLength(html) + ' bytes; ' + checks.exactRecoveries + ' positions.')

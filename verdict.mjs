import { readFileSync } from 'node:fs'
import { VerdictModel } from './vendor/verdict/verdict.js'

// Upstream Balanov/verdict @ 8a4dff142bf293b0ee17acf2c9cc2e138e33da99.
// Same unmodified browser classifier and weights as the upstream fixture test.
const raw = Buffer.from(
  readFileSync(new URL('./vendor/verdict/verdict-q8.bin.b64', import.meta.url), 'ascii'),
  'base64',
)
if (raw.subarray(0, 4).toString() !== 'VRD1') throw Error('Bad Verdict file')
const end = 8 + raw.readUInt32LE(4)
const config = JSON.parse(raw.subarray(8, end).toString('utf8'))
if (config.format !== 'verdict-q8-v1' || raw.length - end !== config.labels.length * config.n_features)
  throw Error('Invalid model shape')
const model = new VerdictModel(config, new Int8Array(raw.buffer, raw.byteOffset + end, raw.length - end))

export function predictRows(text) {
  const rows = []
  for (const [idx, line] of text.split(/\r\n?|\n/).entries()) {
    if (!line.trim()) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      throw Error('Bad JSON at row ' + (idx + 1))
    }
    if (
      typeof row?.command !== 'string' ||
      !Number.isSafeInteger(row.exit_code) ||
      !['stdout', 'stderr'].every((k) => row[k] === undefined || typeof row[k] === 'string')
    )
      throw Error('Expected command, integer exit_code and optional text streams at row ' + (idx + 1))
    rows.push(model.predict(row.command, row.exit_code, row.stdout || '', row.stderr || ''))
  }
  if (!rows.length) throw Error('No Verdict rows')
  return rows
}

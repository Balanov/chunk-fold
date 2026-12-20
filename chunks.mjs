#!/usr/bin/env node
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { MAX, pack, unpack } from './fold.mjs'

const help = [
  'Chunk Fold · Node.js 22.18+ · offline, no npm install required',
  'Start here: open 100-failures.html or run node triage.mjs demo',
  '  node triage.mjs --help          # query original events in your own JSONL',
  '  node chunks.mjs demo            # inspect a shared stack across three processes',
  '  node live.mjs                   # run three intentionally failing local workers',
  '  node --test test.mjs triage.test.mjs',
  '  node chunks.mjs stats input.log',
  '  node chunks.mjs pack input.log -o packed.txt',
  '  node chunks.mjs unpack packed.txt -o restored.log',
  '  node chunks.mjs verdict examples/verdict.jsonl',
  '  node chunks.mjs verdict packed-verdict.txt',
  'Read UTF-8 up to 4 MiB, or use - for stdin. For byte-exact output on PowerShell, use -o.',
  'Output defaults to stdout. A file passed to -o must not already exist.',
  'Keep the original unless folding saves both bytes and o200k_base tokens.',
  'The #!chunk-fold/ prefix is reserved. Unpack before analysis; verdict does this for you.',
  'Log commands are data, never executed. Only use a trusted checkout for optional console-nn.',
  '  python verify_console.py PATH_TO_CONSOLE_NN --input examples/live.fold',
  'Requires Python, NumPy and ai-edge-litert. See results/ for the CPU int8 comparisons.',
].join('\n')

async function readInput(file) {
  if (file !== '-') {
    const stat = statSync(file)
    if (!stat.isFile() || stat.size > MAX) throw Error('Expected a regular file no larger than 4 MiB')
    return readFileSync(file)
  }
  const chunks = []
  let n = 0
  for await (const buf of process.stdin) {
    n += buf.length
    if (n > MAX) throw Error('Input exceeds 4 MiB')
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

function describe(input, result) {
  return {
    folded: result.folded,
    blocks: result.blocks,
    references: result.references,
    bytes: [input.length, result.data.length],
    o200k_base: [result.before, result.after],
    savedPercent: result.before
      ? Number(((100 * (result.before - result.after)) / result.before).toFixed(2))
      : 0,
    byteExact: unpack(result.data).equals(input),
  }
}
async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { output: { type: 'string', short: 'o' }, help: { type: 'boolean', short: 'h' } },
  })
  const [command, file] = positionals
  if (!command || values.help || command === 'help') {
    console.log(help)
    return
  }
  if (command === 'demo' && positionals.length === 1 && values.output === undefined) {
    const input = readFileSync(new URL('./examples/crash.log', import.meta.url))
    const encoded = pack(input)
    const report = describe(input, encoded)
    const packet = encoded.data.toString()
    console.log('One stack, three processes. Each @{1} points to the shared block below.\n')
    console.log(packet.slice(packet.indexOf('\n---\n') + 5).trimEnd())
    console.log('\n@{1} =\n' + packet.split('\n---\n')[0].split('\n').slice(2).join('\n'))
    console.log(
      '\nTokens (o200k_base): ' + report.o200k_base.join(' → ') + ' (−' + report.savedPercent + '%).',
    )
    console.log(
      'Bytes: ' +
        report.bytes.join(' → ') +
        '. Restored: ' +
        (report.byteExact ? 'byte-for-byte' : 'ERROR') +
        '.',
    )
    return
  }
  if (!['pack', 'unpack', 'stats', 'verdict'].includes(command) || positionals.length !== 2)
    throw Error('Check arguments: node chunks.mjs --help')
  const input = await readInput(file)
  let output
  if (command === 'unpack') output = unpack(input)
  else if (command === 'pack') output = pack(input).data
  else if (command === 'stats') output = JSON.stringify(describe(input, pack(input)), null, 2) + '\n'
  else {
    const { predictRows } = await import('./verdict.mjs')
    output =
      predictRows(
        unpack(input)
          .toString('utf8')
          .replace(/^\uFEFF/, ''),
      )
        .map((row, i) => JSON.stringify({ row: i + 1, ...row }))
        .join('\n') + '\n'
  }
  if (values.output !== undefined) writeFileSync(values.output, output, { flag: 'wx', mode: 0o600 })
  else process.stdout.write(output)
}
main().catch((err) => {
  console.error(
    err.code === 'EEXIST' ? 'Output already exists. Choose a new path.' : err.message || 'Processing failed',
  )
  process.exitCode = 2
})

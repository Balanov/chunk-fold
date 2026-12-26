#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline'
import { readFileSync, statSync } from 'node:fs'
import { once } from 'node:events'
import { MAX, pack } from './fold.mjs'
import { buildIndex, measureOne, respond, wire } from './agent.mjs'
import { consoleClassifier } from './console-bridge.mjs'
import { firstLineCost } from './controls.mjs'

import { relative, sep } from 'node:path'
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const help = [
  'Chunk Fold ' + version + ' · Anton Balanov · Node.js 22.18+',
  '100 failures. One outlier. One read.',
  '',
  'Try the bundled SQLite capture: node triage.mjs demo (from the project root)',
  '  chunk-fold get --sample <event-id>      Read one original record from that capture.',
  '',
  'Your own logs:',
  '  chunk-fold ci FILE [--details]         Analyze failures without making JSONL first.',
  '    --format auto|vitest|jest|pytest|junit|jsonl|log (pytest = pytest-json-report).',
  '    --details includes untrusted messages, locations and variable values. Keep private.',
  '    Raw log markers are not test counts. Similarity is not a root-cause diagnosis.',
  '  chunk-fold index batch.jsonl            List exact groups and event IDs.',
  '  chunk-fold get batch.jsonl <event-id>   Return original JSONL including its line ending.',
  '  chunk-fold probe batch.jsonl            Measure a single lookup or report no unique outlier.',
  '  chunk-fold serve batch.jsonl            Read {"name":"read_event","id":"..."} lines on stdin.',
  '  chunk-fold stats input.log              Compare byte and o200k_base token counts.',
  '  chunk-fold pack input.log -o log.fold   Fold only when both counts decrease.',
  '  chunk-fold unpack log.fold -o copy.log  Restore a byte-exact copy.',
  '  chunk-fold verdict batch.jsonl          Run Verdict on the restored data.',
  '',
  'For a local checkout use node triage.mjs instead of chunk-fold.',
  'To record a new sample from the package directory: node capture.mjs --out NEW_DIR',
  'UTF-8, max 4 MiB restored. Triage accepts up to 4096 JSONL records, raw or .fold.',
  'Fields: pid and exit_code (integers), command (string), optional stdout/stderr (strings).',
  'pack/unpack/stats/verdict accept - for stdin. Use -o with a new path for exact bytes.',
  'The index groups by command, exit code, stdout and stderr, not by predicted class.',
  'Keep files private: serve lets its caller retrieve any record in the batch.',
  '',
  'Verdict is bundled. The demo replays saved console-nn scores. For live dual analysis,',
  'add --console TRUSTED_CONSOLE_NN --python PYTHON to index, serve, probe or capture.mjs.',
  'Tested: console-nn 8b6f0bb (CPU int8), Python 3.12, NumPy 2.2.6, ai-edge-litert 2.5.0.',
].join('\n')
async function main() {
  if (['pack', 'unpack', 'stats', 'verdict'].includes(process.argv[2])) {
    await import('./chunks.mjs')
    return
  }
  if (process.argv[2] === 'ci') {
    const { positionals, values } = parseArgs({
      args: process.argv.slice(3),
      allowPositionals: true,
      options: { format: { type: 'string', default: 'auto' }, details: { type: 'boolean' } },
    })
    if (positionals.length !== 1) throw Error('Use ci FILE [--format FORMAT] [--details]')
    const file = positionals[0]
    const stat = statSync(file)
    if (!stat.isFile() || stat.size > MAX) throw Error('Expected a regular report of at most 4 MiB')
    const { analyzeCI } = await import('./reports.mjs')
    const result = analyzeCI(readFileSync(file), { ...values, format: values.format === 'json' ? 'auto' : values.format })
    const output = values.format === 'json' ? result.groups.map(group => ({
      key: group.variants[0].ids[0],
      count: group.count,
      ids: group.variants.flatMap(variant => variant.ids),
      firstDifferingEvent: group.variants[1]?.ids[0] ?? null,
    })) : result
    process.stdout.write(wire(output))
    return
  }
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      sample: { type: 'boolean' },
      console: { type: 'string' },
      python: { type: 'string' },
    },
  })
  const [cmd, file, id] = positionals
  if (values.help || !cmd) {
    console.log(help)
    return
  }
  if (values.sample) {
    if (cmd !== 'get' || positionals.length !== 2 || values.console || values.python)
      throw Error('Use get --sample <event-id>')
    const sample = buildIndex(readFileSync(new URL('./incident/workers.fold', import.meta.url)))
    process.stdout.write(respond(sample, { name: 'read_event', id: file }).record)
    return
  }
  if (cmd === 'demo' && positionals.length === 1 && !values.console && !values.python) {
    const fixture = readFileSync(new URL('./incident/workers.jsonl', import.meta.url))
    const recorded = JSON.parse(readFileSync(new URL('./incident/proof.json', import.meta.url)))
    const idx = buildIndex(fixture, () => recorded.consoleNN)
    const run = measureOne(idx)
    if (
      run.status !== 'fetched' ||
      idx.namespace !== recorded.namespace ||
      JSON.stringify(run) !== JSON.stringify(recorded.run)
    )
      throw Error('Replay does not match the captured incident')
    const event = JSON.parse(run.response.record)
    console.log('100 FAILED IMPORTS · recorded SQLite run · all exit 1')
    for (const g of idx.summary.groups)
      console.log(
        '  ' +
          String(g.count).padStart(2) +
          ' ×  ' +
          g.id +
          '   Verdict: ' +
          g.verdict +
          '   console-nn: ' +
          g.console,
      )
    console.log('\nOne read_event → PID ' + event.pid + ' · ' + event.stderr.split('\n')[0])
    const t = run.tokens
    console.log(
      'o200k_base: ' +
        t.raw +
        ' raw · ' +
        pack(fixture).after +
        ' lossless · ' +
        firstLineCost(idx) +
        ' first lines only (PID + exit + error)',
    )
    console.log(
      'One lookup: ' +
        t.summary +
        ' index & protocol + ' +
        t.request +
        ' request + ' +
        t.response +
        ' response = ' +
        t.total +
        ' tokens.',
    )
    console.log(
      'Exact grouping chose the only singleton. Verdict ran locally; console-nn results are recorded. No LLM used.',
    )
    const path = relative(process.cwd(), import.meta.filename)
      .split(sep)
      .join('/')
    const safePath = /^[a-z0-9_./:-]+$/i.test(path)
    if (!safePath) console.log('From the project directory:')
    const invoke = 'node ' + (safePath ? path : 'triage.mjs')
    console.log('Read the original: ' + invoke + ' get --sample ' + run.request.id)
    return
  }
  if (
    !['get', 'probe', 'serve', 'index'].includes(cmd) ||
    positionals.length !== (cmd === 'get' ? 3 : 2) ||
    !file ||
    (values.python && !values.console)
  )
    throw Error('Invalid arguments. Use --help.')
  const stat = statSync(file)
  if (!stat.isFile() || stat.size > MAX) throw Error('Expected a regular batch of at most 4 MiB')
  const model = values.console ? consoleClassifier(values.console, values.python) : null
  const index = buildIndex(readFileSync(file), model)
  if (cmd === 'get') {
    process.stdout.write(respond(index, { name: 'read_event', id }).record)
    return
  }
  if (cmd === 'probe') {
    process.stdout.write(wire(measureOne(index)))
    return
  }
  process.stdout.write(wire(index.summary))
  if (cmd !== 'serve') return
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false })
  for await (const line of rl) {
    let answer
    try {
      if (line.length > 256) throw Error()
      answer = respond(index, JSON.parse(line))
    } catch {
      answer = { error: 'Invalid request or unavailable event ID' }
    }
    if (!process.stdout.write(wire(answer))) await once(process.stdout, 'drain')
  }
}
main().catch((e) => {
  console.error('triage: ' + e.message)
  process.exitCode = 2
})

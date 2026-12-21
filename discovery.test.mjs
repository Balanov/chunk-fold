import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { pack, unpack, tokens } from './fold.mjs'

const site = 'https://balanov.github.io/chunk-fold/'
const load = (path) => {
  const file = new URL(path, import.meta.url)
  assert.ok(existsSync(file), 'missing published asset: ' + path)
  return readFileSync(file, 'utf8')
}
const prose = (html) =>
  html
    .split('<body>')[1]
    .split('</body>')[0]
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
const captures = () => JSON.parse(load('100-failures.html').split('id="run">')[1].split('</script>')[0]).cases

// Missing evidence in a script-free client, or a change to the site's canonical paths.
test('a crawler can reach the report and see both payloads without executing the demo', () => {
  const demo = load('100-failures.html')
  assert.ok(prose(demo).includes('17,500'), 'SQLite input is hidden in the JavaScript payload')
  assert.ok(prose(demo).includes('2,954'))
  assert.ok(prose(demo).includes('389'))
  assert.ok(demo.includes('href="' + site + 'results/"'))
  const report = load('results/index.html')
  for (const [html, url] of [
    [demo, site],
    [report, site + 'results/'],
  ]) {
    assert.ok(html.includes('rel="canonical" href="' + url + '"'))
    assert.doesNotMatch(html, /<meta[^>]*noindex/i)
    assert.equal(html.match(/<h1\b/g)?.length, 1)
    assert.match(prose(html), /Anton Balanov/)
    const graph = JSON.parse(html.split('<script type="application/ld+json">')[1].split('</script>')[0])
    assert.equal(graph.url, url)
    assert.equal(graph.author.name, 'Anton Balanov')
    assert.equal(graph.author.url.replace(/\/$/, ''), 'https://github.com/Balanov')
  }
  assert.doesNotMatch(report, /<script(?! type="application\/ld\+json")|<iframe|<form/i)
  const schema = JSON.parse(report.split('<script type="application/ld+json">')[1].split('</script>')[0])
  assert.equal(schema.distribution.contentUrl, site + 'results/cases.json')
  assert.match(prose(report), /UNIQUE constraint failed: users.email/)
  assert.match(prose(report), /NOT NULL constraint failed: users.email/)
  assert.match(prose(report), /70000/)
  assert.ok(prose(report).includes('node controls.mjs'))
})

test('each public group and token budget matches the capture, not the array order of the sorted index', () => {
  const data = JSON.parse(load('results/cases.json'))
  const all = captures()
  assert.equal(data.schemaVersion, 1)
  assert.equal(data.author.name, 'Anton Balanov')
  assert.equal(data.tokenizer, 'o200k_base')
  assert.equal(data.cases.length, 6)
  assert.deepEqual(
    data.cases.map((c) => c.key),
    ['sqlite', 'json', 'http', 'gzip', 'config', 'urls'],
  )
  assert.deepEqual(
    data.cases.map((c) => c.oneRead.event),
    [30, 74, 8, 92, 47, 61],
  )
  const report = load('results/index.html')
  const text = prose(report)
  for (const c of data.cases) {
    const fixture = all.find((f) => f.key === c.key)
    const proof = fixture.proof
    assert.equal(c.events, 100)
    assert.equal(c.replay, site + '?case=' + c.key)
    assert.equal(c.permalink, site + 'results/#' + c.key)
    assert.ok(report.includes('id="' + c.key + '"') && report.includes('href="' + c.replay + '"'))
    assert.ok(report.includes(c.source) && c.source.includes('/' + data.sourceRevision + '/incident/'))
    assert.deepEqual(
      c.groups.map((g) => g.count),
      [99, 1],
    )
    for (const g of c.groups) {
      const original = proof.run.summary.groups.find((x) => x.id === g.firstId)
      assert.equal(g.count, original.count)
      assert.equal(g.verdict, original.verdict)
      assert.equal(g.consoleNN, original.console)
      assert.equal(g.focusLine, original.focusLine)
      const n = Number(g.firstId.split(':')[1]) - 1
      const err = fixture.raw
        ? JSON.parse(fixture.raw.split('\n')[n]).stderr
        : fixture.outputs[fixture.events[n][1]]
      assert.equal(g.diagnostic, err.split('\n')[0])
      assert.ok(text.includes(g.diagnostic))
    }
    assert.equal(c.input.bytes, proof.lossless.rawBytes)
    assert.equal(c.packet.bytes, proof.lossless.bytes)
    assert.equal(c.packet.tokens, proof.lossless.tokens)
    assert.equal(c.input.tokens, proof.run.tokens.raw)
    assert.equal(c.oneRead.id, proof.run.request.id)
    assert.equal(c.oneRead.tokens, proof.run.tokens.total)
    assert.equal(c.oneRead.tokens, c.oneRead.indexTokens + c.oneRead.requestTokens + c.oneRead.responseTokens)
    for (const value of [c.input.tokens, c.packet.tokens, c.oneRead.tokens])
      assert.ok(text.includes(value.toLocaleString('en-US')))
  }
  const sqlite = data.cases[0]
  const bytes = Buffer.from(load('incident/workers.jsonl'))
  const packet = pack(bytes)
  assert.deepEqual(unpack(packet.data), bytes)
  assert.equal(sqlite.packet.tokens, tokens(packet.data.toString()))
  assert.deepEqual([sqlite.input.tokens, sqlite.packet.tokens, sqlite.oneRead.tokens], [17500, 2954, 389])
  assert.deepEqual(
    data.cases[4].groups.map((x) => [x.verdict, x.consoleNN]),
    [
      ['blocked', 'fail'],
      ['failure', 'fail'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(data), /"(?:pid|record|stdout|stderr|response)":/)
})

test('the sitemap lists only the two distinct pages; discovery and citation files point back to the project', () => {
  const listed = [...load('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((x) => x[1])
  assert.deepEqual(listed, [site, site + 'results/'])
  const ai = load('llms.txt')
  const cite = load('CITATION.cff')
  assert.ok(ai.startsWith('# Chunk Fold\n'))
  for (const link of [
    site,
    site + 'results/',
    site + 'results/cases.json',
    'https://github.com/Balanov/chunk-fold',
  ])
    assert.ok(ai.includes('(' + link + ')'))
  for (const value of [
    'cff-version: 1.2.0',
    'Anton',
    'Balanov',
    'https://github.com/Balanov/chunk-fold',
    'Apache-2.0',
  ])
    assert.ok(cite.includes(value))
  assert.ok(load('README.md').includes(site + 'results/'))
  const manifest = JSON.parse(load('package.json'))
  for (const path of [
    'results/index.html',
    'results/cases.json',
    'llms.txt',
    'sitemap.xml',
    'CITATION.cff',
    'web/discovery.mjs',
    'web/results.css',
    'web/results.html',
    'discovery.test.mjs',
  ])
    assert.ok(manifest.files.includes(path), path + ' missing from source package')
})

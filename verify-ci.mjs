// Offline checks for the five GitHub job ZIP entries. No network or log execution.
// Supply an input directory with job-<jobId>.log files; optional second argument: one job ID.
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { MAX, pack, unpack } from './fold.mjs'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const exit = '##[error]Process completed with exit code 1.'
const pytestChecks = [
  ['FAILED test_pytester_user_site_ignores_hidden_pth.py::test_user_site_startup', 1],
  ['E       assert 1 == 0', 1],
  [':878: AssertionError', 1],
  ["AssertionError: assert {'passed': 0,", 2],
  [exit, 1],
]
const jestChecks = (test, expectedFile, warnings) => [
  [test, 15],
  ['##[error]expect(received).toMatch(expected)', 3],
  ['PASS\\s__tests__\\/' + expectedFile + '.test.js', 15],
  ['Your test suite is leaking memory. Please ensure all references are cleaned.', warnings],
  ['##[error]Final attempt failed. Child_process exited with error code 1', 1],
]
const pytest = {
  repo: 'pytest-dev/pytest',
  run: '50730961140',
  attempt: 1,
  head: 'f6fc9d6ee8378c7add09c971f520e2558def3dc0',
  checkout: '1751d3a0a6a3a47ef369f3089fdddecf4b74b8ab',
  markers: pytestChecks,
}
const jest = {
  repo: 'jestjs/jest',
  run: '50796976582',
  attempt: 1,
  head: 'a47fa649a8f20e79f7740d59941e2388cfe89a51',
  checkout: 'a47fa649a8f20e79f7740d59941e2388cfe89a51',
}
const sources = [
  {
    repo: 'Balanov/shim',
    run: '41767267424',
    attempt: 3,
    head: '7ab4d7a3371efd760573deaaf69a6dbd78a68ce5',
    checkout: 'c0fbc819ffd9731dd465a25d2d67c933de5bfbc3',
    job: '127604746336',
    entry: '0_test (ubuntu-latest).txt',
    expected: '01ddbb51fb111b49003d67abed31df131d07ce6f8e489cfc2b9d257b8256557f',
    markers: [
      ['--- FAIL: TestStdioMCPTool (0.01s)', 1],
      ['manager_test.go:68: unexpected result: "" MCP server closed stdio: ', 1],
      ['FAIL\tgithub.com/Balanov/shim/internal/mcp\t0.016s', 1],
      [exit, 1],
    ],
  },
  {
    ...pytest,
    job: '156544738894',
    entry: '24_build (windows-py310-pluggy).txt',
    expected: '6c2b3137a0b834162cd3d3e2404c704633eb9efa6f9bf72466965a9ea5fa46f5',
  },
  {
    ...pytest,
    job: '156544738952',
    entry: '31_build (windows-py310-xdist).txt',
    expected: 'bfcc7ad92dc8dc975a131635985921c32881f796bd7e46a56f004679dc50c3fc',
  },
  {
    ...jest,
    job: '156762729319',
    entry: '5_test-ubuntu _ Node nightly on ubuntu-latest (3_4).txt',
    expected: '4da89f1ece45e292b9c44cf2b24e9e1403144c358254a1b69267786925ecefae',
    markers: jestChecks('detectLeaksSourceMaps.test.ts', 'a', 18),
  },
  {
    ...jest,
    job: '156762729236',
    entry: '8_test-ubuntu _ Node nightly on ubuntu-latest (4_4).txt',
    expected: '3773c932bd2a4c64fa678c0ba8187bf1fdae19fce60f5f0073caf3a857974eb5',
    markers: jestChecks('jestEnvironmentJsdom.test.ts', 'b', 9),
  },
]
const [dir, only] = process.argv.slice(2)
const selected = sources.filter((s) => !only || s.job === only)
if (!dir || !selected.length) throw Error('Usage: node verify-ci.mjs DIRECTORY [JOB_ID]')
const jobs = selected.map(({ markers, expected, ...source }) => {
  const file = join(dir, 'job-' + source.job + '.log')
  const stat = statSync(file)
  assert.ok(stat.isFile() && stat.size <= MAX)
  const input = readFileSync(file)
  assert.equal(sha256(input), expected, 'Not the pinned ZIP entry: ' + source.job)
  const raw = input.toString('utf8')
  assert.ok(
    raw.includes(source.checkout) &&
      raw.includes('Current runner version:') &&
      raw.includes('Cleaning up orphan processes'),
  )
  const result = pack(input)
  const restored = unpack(result.data)
  assert.ok(input.equals(restored), 'Round trip changed bytes')
  const texts = [raw, result.data.toString('utf8'), restored.toString('utf8')]
  const checks = markers.map(([literal, count]) => {
    const [original, packet, decoded] = texts.map((text) => text.split(literal).length - 1)
    assert.equal(original, count)
    assert.equal(decoded, original)
    assert.ok(packet > 0, 'Not visible in the packet: ' + literal)
    return { literal, original, packet, decoded }
  })
  return {
    ...source,
    url: 'https://github.com/' + source.repo + '/actions/runs/' + source.run + '/job/' + source.job,
    sha256: expected,
    restoredSha256: sha256(restored),
    packetSha256: sha256(result.data),
    byteExact: true,
    folded: result.folded,
    blocks: result.blocks,
    references: result.references,
    bytes: [input.length, result.data.length],
    o200k_base: [result.before, result.after],
    LF: raw.split('\n').length - 1,
    CRLF: raw.split('\r\n').length - 1,
    utf8BOM: raw.startsWith('\ufeff'),
    checks,
  }
})
const pair = (field) => [0, 1].map((i) => jobs.reduce((total, j) => total + j[field][i], 0))
const checks = jobs.flatMap((j) => j.checks)
console.log(
  JSON.stringify(
    {
      baseline: '9a704afa5f8f640cfefc949c75b868e5d365d21d',
      scope:
        'Complete job text entries from GitHub run ZIPs. No filtering, concatenation or normalization. Not runner stdout before GitHub processing.',
      jobs,
      totals: {
        jobs: jobs.length,
        folded: jobs.filter((j) => j.folded).length,
        bytes: pair('bytes'),
        o200k_base: pair('o200k_base'),
        checks: checks.length,
        counts: Object.fromEntries(
          ['original', 'packet', 'decoded'].map((k) => [k, checks.reduce((n, c) => n + c[k], 0)]),
        ),
      },
    },
    null,
    2,
  ),
)

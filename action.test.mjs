import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

test('a runtime-only install works in a consumer without exposing Chunk Fold tests to discovery', (t) => {
  const { dir, workspace, summary } = runner(t, report(['Timeout']))
  const destination = join(workspace, '.github', 'actions', 'chunk-fold')
  const build = () =>
    spawnSync(process.execPath, [join(import.meta.dirname, 'build-action.mjs'), destination], {
      cwd: dir,
      encoding: 'utf8',
    })
  const r = build()
  assert.equal(r.status, 0, r.stderr)
  assert.notEqual(build().status, 0, 'never overwrite a consumer directory')
  const paths = readdirSync(destination, { recursive: true, encoding: 'utf8' })
  assert.ok(paths.every((f) => !/(?:\.test\.|^test\.|__tests__|node_modules)/i.test(f)))
  for (const f of ['action.yml', 'NOTICE', 'LICENSE', 'vendor/sax-LICENSE.md', 'vendor/tokenizer-LICENSE'])
    assert.ok(readFileSync(join(destination, f)).length > 0)
  const action = spawnSync(process.execPath, [join(destination, 'action.mjs')], {
    cwd: workspace,
    encoding: 'utf8',
    env: { GITHUB_WORKSPACE: workspace, GITHUB_STEP_SUMMARY: summary },
  })
  assert.equal(action.status, 0, action.stderr)
  assert.match(readFileSync(summary, 'utf8'), /1 failed test/)
})

function runner(t, report) {
  const dir = mkdtempSync(join(import.meta.dirname, '.ci-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const workspace = join(dir, 'src')
  mkdirSync(workspace)
  const file = join(workspace, 'test-results.json')
  const summary = join(dir, 'summary')
  writeFileSync(file, typeof report === 'string' ? report : JSON.stringify(report))
  writeFileSync(summary, 'Existing step content\n')
  const env = {
    GITHUB_WORKSPACE: workspace,
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_REPOSITORY: 'owner/repo',
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_RUN_ID: '1234',
    INPUT_REPORT: 'test-results.json',
    INPUT_FORMAT: 'auto',
  }
  function run(extra = {}) {
    const r = spawnSync(process.execPath, [join(import.meta.dirname, 'action.mjs')], {
      cwd: workspace,
      encoding: 'utf8',
      timeout: 10000,
      env: { ...env, ...extra },
    })
    return { ...r, md: readFileSync(summary, 'utf8') }
  }
  return { run, file, dir, workspace, summary }
}
const hostile = 'untrusted-demo-value <img src=x> [open](https://evil.invalid) | @all\n::warning::untrusted'
const report = (messages) => ({
  testResults: [
    {
      name: hostile,
      status: 'failed',
      assertionResults: messages.map((message) => ({
        status: 'failed',
        title: hostile,
        failureMessages: [message],
      })),
    },
  ],
})

test('Action appends only bounded counts and trusted categories; never turns report text into Markdown or commands', (t) => {
  const { run, file } = runner(
    t,
    report([
      'Timeout request_id=123 ' + hostile,
      'Timeout request_id=456 ' + hostile,
      'TypeError: ' + hostile,
    ]),
  )
  const original = readFileSync(file)
  const r = run()
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout + r.stderr, '')
  assert.ok(r.md.startsWith('Existing step content\n'))
  assert.match(r.md, /3 failed tests/)
  assert.match(r.md, /2 structural patterns/)
  assert.match(r.md, /\| 2 \| Timeout \| 2 \|/)
  assert.match(r.md, /https:\/\/github.com\/owner\/repo\/actions\/runs\/1234\)/)
  assert.doesNotMatch(r.md, /untrusted|<img|evil|@all|::|request_id|456/)
  assert.ok(original.equals(readFileSync(file)))
})

test('Bad data and paths cannot read beyond the workspace or print untrusted input', (t) => {
  const { run, dir, workspace } = runner(t, '{' + hostile)
  mkdirSync(join(dir, 'outside'))
  writeFileSync(join(dir, 'outside', 'report.json'), JSON.stringify(report(['timeout'])))
  symlinkSync(
    join(dir, 'outside'),
    join(workspace, 'linked'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  for (const file of [
    'test-results.json',
    '../outside/report.json',
    'linked/report.json',
    join(dir, 'outside', 'report.json'),
    'missing.json',
  ]) {
    const r = run({ INPUT_REPORT: file })
    assert.equal(r.status, 1)
    assert.doesNotMatch(r.stdout + r.stderr + r.md, /untrusted|evil|::|outside|linked|missing.json/)
    assert.match(r.md, /could not analyze/i)
  }
})

test('A log is not a failed-test count; untrusted URL fragments cannot create a second link', (t) => {
  const { run } = runner(t, '2026-12-21T13:59:37Z ##[error]' + hostile)
  const r = run({
    GITHUB_REPOSITORY: 'owner/repo)\n[open](https://evil.invalid',
    GITHUB_SERVER_URL: 'javascript:alert(1)',
  })
  assert.equal(r.status, 0)
  assert.match(r.md, /1 diagnostic marker/)
  assert.doesNotMatch(r.md, /\d+ failed test|javascript|evil|\]\(/)
})

test('Error-only suites and truncated tables are explicit; no data loss in report files', (t) => {
  const suite = runner(t, {
    testResults: [{ status: 'failed', assertionResults: [], message: 'Cannot find module x' }],
  }).run()
  assert.equal(suite.status, 0)
  assert.match(suite.md, /0 failed tests/)
  assert.match(suite.md, /1 other error/)
  const n = runner(t, report(Array.from({ length: 40 }, (_, i) => 'Expected value ' + i))).run()
  assert.equal(n.status, 0)
  assert.match(n.md, /40 structural patterns/)
  assert.match(n.md, /28 more patterns/)
  assert.ok(n.md.length < 2100)
})

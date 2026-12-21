import { appendFileSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { MAX } from './fold.mjs'
import { analyzeCI } from './reports.mjs'

const env = process.env
const target = env.GITHUB_STEP_SUMMARY
const plural = (n, unit) => n + ' ' + unit + (n === 1 ? '' : 's')

function runLink() {
  const host = env.GITHUB_SERVER_URL ?? 'https://github.com'
  const repo = env.GITHUB_REPOSITORY ?? ''
  const run = env.GITHUB_RUN_ID ?? ''
  if (
    !/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(host) ||
    !/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repo) ||
    ['.', '..'].includes(repo.split('/')[1]) ||
    !/^[1-9]\d*$/.test(run)
  )
    return ''
  return '[View original run logs](' + host + '/' + repo + '/actions/runs/' + run + ')'
}

function readReport() {
  const root = realpathSync(env.GITHUB_WORKSPACE)
  const file = env.INPUT_REPORT || 'test-results.json'
  if (isAbsolute(file) || file.includes(':') || file.split(/[\\/]/).includes('..')) throw Error()
  const path = realpathSync(resolve(root, file))
  const rest = relative(root, path)
  if (!rest || rest === '..' || rest.startsWith('..' + sep) || isAbsolute(rest)) throw Error()
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > MAX) throw Error()
  return readFileSync(path)
}

// Never interpolate file names, test output, user-supplied labels or exception text.
function summary(result) {
  const headline =
    result.format === 'log'
      ? plural(result.failures, 'diagnostic marker')
      : result.format === 'jsonl'
        ? plural(result.failures, 'nonzero exit')
        : plural(result.failedTests, 'failed test') + ' · ' + plural(result.otherErrors, 'other error')
  const rows = [
    '## Chunk Fold · Build analysis',
    '',
    '**' + headline + '**',
    '',
    plural(result.patterns, 'structural pattern') + ' · ' + plural(result.exactGroups, 'exact variant'),
    '',
  ]
  if (result.groups.length) {
    rows.push('| Pattern | Count | Category | Exact variants |', '| :--- | ---: | :--- | ---: |')
    for (const [i, g] of result.groups.slice(0, 12).entries())
      rows.push('| ' + (i + 1) + ' | ' + g.count + ' | ' + g.category + ' | ' + g.exactVariants + ' |')
    rows.push('')
    if (result.patterns > 12) rows.push(plural(result.patterns - 12, 'more pattern') + ' not shown.', '')
  }
  if (result.format === 'log')
    rows.push('Markers may include retries or downstream errors. They are not a test count.', '')
  rows.push('Similar output does not establish a shared cause. Raw messages are omitted.', '', runLink(), '')
  return rows.join('\n')
}

try {
  if (!target || !lstatSync(target).isFile()) throw Error()
  const report = readReport()
  const analysis = analyzeCI(report, { format: env.INPUT_FORMAT || 'auto' })
  appendFileSync(target, summary(analysis))
} catch {
  const msg = 'Chunk Fold could not analyze this report. Check the path, format and 4 MiB limit.'
  try {
    if (target && lstatSync(target).isFile())
      appendFileSync(target, '## Chunk Fold · Build analysis\n\n' + msg + '\n')
  } catch {
    /* no writable summary */
  }
  process.stderr.write(msg + '\n')
  process.exitCode = 1
}

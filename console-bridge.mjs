import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

// Both paths are supplied by the operator, never by JSONL or by read_event requests.
export function consoleClassifier(root, python = 'python') {
  if (!root) throw Error('Supply a trusted console-nn checkout')
  const file = fileURLToPath(new URL('./console_bridge.py', import.meta.url))
  return (texts) => {
    const r = spawnSync(python, ['-B', file, resolve(root)], {
      encoding: 'utf8',
      input: JSON.stringify(texts),
      timeout: 90000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    })
    if (r.error || r.status !== 0)
      throw Error(
        'console-nn did not run. Check the trusted checkout, Python, NumPy and LiteRT. No fallback was used.',
      )
    const rows = JSON.parse(r.stdout)
    if (
      !Array.isArray(rows) ||
      rows.length !== texts.length ||
      rows.some((row) => !['success', 'fail', 'block', 'unknown'].includes(row.status))
    )
      throw Error('Invalid console-nn output')
    return rows
  }
}

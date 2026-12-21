import { constants, copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

// Explicit runtime allowlist: never add tests, demo data or a package.json to the consumer.
const runtime = [
  'action.yml',
  'action.mjs',
  'reports.mjs',
  'patterns.mjs',
  'junit.mjs',
  'decision.mjs',
  'fold.mjs',
  'vendor/sax.cjs',
  'vendor/sax-LICENSE.md',
  'vendor/tokenizer-LICENSE',
  'vendor/o200k.mjs',
  ...[0, 40000, 80000, 120000, 160000].map((i) => 'vendor/ranks-' + i + '.mjs'),
  'LICENSE',
  'NOTICE',
]
if (process.argv.length !== 3 || !process.argv[2]) throw Error('Usage: node build-action.mjs NEW_DIRECTORY')
const dir = resolve(process.argv[2])
mkdirSync(dirname(dir), { recursive: true })
mkdirSync(dir)
mkdirSync(join(dir, 'vendor'))
for (const file of runtime)
  copyFileSync(join(import.meta.dirname, file), join(dir, file), constants.COPYFILE_EXCL)

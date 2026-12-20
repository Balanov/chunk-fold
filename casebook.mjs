// The same fixed program runs in each of 100 isolated Node processes per case.
// No file paths, input from user logs, HTTP requests or external services are used.
export const casebook = [
  {
    key: 'sqlite',
    name: 'SQLite imports',
    at: 30,
    lead: 'All 100 SQLite imports exited with code 1. Which one failed for a different reason?',
    rare: [
      'Missing',
      'email.',
      'SQLite rejected import #N because the required email field was NULL. The other 99 imports failed because the email address already existed. All 100 exited with code 1.',
    ],
    common: [
      'Duplicate',
      'email.',
      'SQLite rejected import #N because the email address was already in the database. The same error appears in 98 other logs.',
    ],
    markers: ['UNIQUE constraint failed: users.email', 'NOT NULL constraint failed: users.email'],
    story:
      'Each import wrote to its own in-memory SQLite database. We supplied a duplicate email address 99 times and a null value once.',
  },
  {
    key: 'json',
    name: 'JSON parsing',
    at: 74,
    lead: 'All 100 payloads failed JSON parsing. Can you find the one with a different syntax error?',
    rare: [
      'Trailing',
      'comma.',
      'Payload #N has a comma after its last property. The other 99 payloads ended before the value arrived.',
    ],
    common: [
      'Incomplete',
      'JSON.',
      'Payload #N ends after a colon, before the value. The parser reported this error 99 times.',
    ],
    markers: ['Unexpected end of JSON input', 'Expected double-quoted property name'],
    story:
      'Node parsed 99 incomplete objects and one object with a trailing comma. Each input caused a genuine JSON syntax error.',
    code: `function parsePayload() { JSON.parse(rare ? '{"id":7,}' : '{"id":') }
function run() { parsePayload() }`,
  },
  {
    key: 'http',
    name: 'API tests',
    at: 8,
    lead: '100 API tests expected HTTP 200. All failed. Which test got a different response from the rest?',
    rare: [
      'Access',
      'denied.',
      'Test #N received 401 Unauthorized. The other 99 received 503 Service Unavailable. Retrying a service outage would miss the authentication problem.',
    ],
    common: [
      'Service',
      'unavailable.',
      'Test #N received HTTP 503 instead of 200. It matches the other 98 service failures.',
    ],
    markers: ['expected HTTP 200, received 503', 'expected HTTP 200, received 401'],
    story:
      'We passed fixed status codes to real Node assertions: 99 simulated HTTP 503 responses and one 401. No network calls were made.',
    code: `const assert = require('node:assert/strict')
function checkStatus(status) { assert.equal(status,200,'expected HTTP 200, received '+status) }
function run() { checkStatus(rare ? 401 : 503) }`,
  },
  {
    key: 'gzip',
    name: 'Archive checks',
    at: 92,
    lead: '100 archive checks failed. One file failed at a different point in decompression. Which one?',
    rare: [
      'Truncated',
      'archive.',
      'Archive #N started with a valid gzip header but ended too soon. The other 99 inputs were plain text, not gzip archives.',
    ],
    common: [
      'Wrong',
      'format.',
      'Archive #N was plain text. The gzip reader rejected its header, just as it did for 98 other inputs.',
    ],
    markers: ['incorrect header check', 'unexpected end of file'],
    story:
      'Node tried to decompress 99 plain-text buffers and one gzip buffer with its last eight bytes removed. All data was created in memory.',
    code: `const {gzipSync,gunzipSync} = require('node:zlib')
function unpack(bytes) { gunzipSync(bytes) }
function run() { const bytes=Buffer.from('daily report'); unpack(rare ? gzipSync(bytes).subarray(0,-8) : bytes) }`,
  },
  {
    key: 'config',
    name: 'Build settings',
    at: 47,
    lead: '100 builds stopped during configuration checks. Which one needs a different fix?',
    rare: [
      'Invalid',
      'port.',
      'Build #N specified port 70000, beyond the maximum of 65535. The other 99 builds were missing their deployment region.',
    ],
    common: [
      'Missing',
      'region.',
      'Build #N had no deployment region. The same check stopped 98 other builds.',
    ],
    markers: ['missing deployment region', 'port 70000 is outside 1..65535'],
    story:
      'A small build configuration validator checked 99 settings objects without a region and one with an out-of-range port.',
    code: `function validate(settings) {
  if(!settings.region) throw new Error('missing deployment region')
  if(settings.port<1||settings.port>65535) throw new RangeError('port '+settings.port+' is outside 1..65535')
}
function run() { validate(rare ? {region:'test',port:70000} : {port:8080}) }`,
  },
  {
    key: 'urls',
    name: 'URL validation',
    at: 61,
    lead: '100 links failed local validation. Which one made it past URL parsing before it failed?',
    rare: [
      'Broken',
      'encoding.',
      'Link #N was a valid URL, but its path ended in an incomplete encoded character. The other 99 inputs were not valid absolute URLs.',
    ],
    common: [
      'Invalid',
      'URL.',
      'Link #N could not be parsed as an absolute URL. The same diagnostic appeared in 98 other records.',
    ],
    markers: ['Invalid URL', 'URI malformed'],
    story:
      'We used Node’s URL parser and URI decoder on 99 invalid URLs and one malformed encoded path. No links were fetched.',
    code: `function parseLink(s) { const u=new URL(s); return decodeURIComponent(u.pathname) }
function run() { parseLink(rare ? 'https://example.invalid/%E0%A4' : 'not a URL') }`,
  },
]

export function isolatedWorker(spec) {
  return [
    "const rare = process.env.RARE === 'yes'",
    spec.code,
    'try { run() } catch(e) { console.error(e.stack);process.exitCode=1 }',
  ].join('\n')
}

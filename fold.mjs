import { createHash } from 'node:crypto'
import { countTokens } from './vendor/o200k.mjs'

// UTF-8 text only. Keep the BOM as an actual character and never normalize newlines.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const MAGIC = '#!chunk-fold/'
export const MAX = 4 * 1024 * 1024
const maxParts = 160_000
const maxBlocks = 8192
const tokenOptions = { disallowedSpecial: new Set() }
export const tokens = (text) => countTokens(text, tokenOptions)
const digest = (b) => createHash('sha256').update(b).digest('base64url')
const prefix = (n) => (n ? '@' + n + '{' : '@{')
const label = (ns, id) => prefix(ns) + id + '}'
function requireOK(ok, msg) {
  if (!ok) throw new Error(msg)
}
function decode(data) {
  requireOK(Buffer.isBuffer(data) && data.length <= MAX, 'Expected at most 4 MiB of UTF-8')
  return decoder.decode(data)
}

// Split on real or JSON-escaped newlines, plus selected text-field boundaries.
// This is lexical, not a JSON rewrite: every byte stays part of some slice.
function pieces(text) {
  const parts = [],
    offsets = [0]
  const boundary =
    /\x5cr\x5cn|\x5c[rn]|\r\n|[\r\n]|"(?:stdout|stderr|message|instructions|output|content|text)"[ \t]*:[ \t]*"/g
  for (const hit of text.matchAll(boundary)) {
    const end = hit.index + hit[0].length
    parts.push(text.slice(offsets.at(-1), end))
    offsets.push(end)
    if (parts.length > maxParts) return null
  }
  if (offsets.at(-1) !== text.length) {
    parts.push(text.slice(offsets.at(-1)))
    offsets.push(text.length)
  }
  return { parts, offsets }
}

function candidates(text, ns) {
  const units = pieces(text)
  if (!units) return []
  const { parts, offsets } = units
  const n = parts.length
  const next = new Int32Array(n).fill(-1)
  const claimed = new Uint8Array(n)
  const last = new Map(),
    groups = []
  // Treat event headers as barriers. Never infer an exit code from another event.
  for (let i = n - 1; i >= 0; --i) {
    if (/^\s*PID\s*[:="#0-9]|"(?:pid|exit_code)"\s*:/i.test(parts[i])) {
      claimed[i] = 1
      continue
    }
    next[i] = last.get(parts[i]) ?? -1
    last.set(parts[i], i)
  }
  // Greedy exact-match selection. Both lookahead and total work are bounded.
  let budget = 120_000 + n * 75
  for (let i = 0; i < n && budget > 0 && groups.length < maxBlocks; ++i) {
    if (claimed[i] || next[i] < 0) continue
    const samples = []
    let span = 0,
      tried = 0,
      best = 0
    for (let j = next[i]; j >= 0 && tried++ < 24 && budget > 0; j = next[j]) {
      const cap = Math.min(512, j - i, n - j)
      let k = 0
      while (k < cap && --budget > 0 && !claimed[i + k] && !claimed[j + k] && parts[i + k] === parts[j + k])
        k++
      if (k) samples.push([j, k])
    }
    // A slightly shorter stack can match many more processes. Compare the number of
    // disjoint repeats, rather than picking the longest pair and swallowing a rare tail.
    const tag = label(ns, groups.length + 1)
    for (const len of new Set(samples.map((s) => s[1]))) {
      const width = offsets[i + len] - offsets[i]
      if (width < 24) continue
      let copies = 0,
        end = i + len
      for (const [pos, same] of samples) {
        if (same < len || pos < end) continue
        copies++
        end = pos + len
      }
      const gain = copies * (width - tag.length - 1)
      if (gain > best) {
        span = len
        best = gain
      }
    }
    if (!span) continue
    const start = offsets[i]
    const value = text.slice(start, offsets[i + span]).replace(/(?:\x5cr\x5cn|\x5c[rn]|\r\n|[\r\n])$/, '')
    const hits = [i]
    for (let j = next[i]; j >= 0 && j + span <= n && --budget > 0; j = next[j]) {
      if (j < hits.at(-1) + span) continue
      let k = 0
      while (k < span && --budget > 0 && !claimed[j + k] && parts[i + k] === parts[j + k]) k++
      if (k === span) hits.push(j)
    }
    if (hits.length < 2) continue
    const length = Buffer.byteLength(value)
    const entry = tag + ' ' + length + '\n' + value + '\n'
    if (hits.length * (length - tag.length) <= Buffer.byteLength(entry)) continue
    // Short, common labels may save bytes but cost more tokens than they replace.
    if (hits.length * (tokens(value) - tokens(tag)) <= tokens(entry)) continue
    for (const hit of hits) claimed.fill(1, hit, hit + span)
    groups.push({ tag, entry, width: value.length, positions: hits.map((hit) => offsets[hit]) })
    i += span - 1
  }
  return groups
}

export function pack(data) {
  const text = decode(data)
  requireOK(!text.startsWith(MAGIC), 'Reserved chunk-fold header; do not pack a packet twice')
  const before = tokens(text)
  const plain = { data, folded: false, blocks: 0, references: 0, before, after: before }
  if (data.length < 96) return plain
  let ns = 0
  while (ns < 32 && text.includes(prefix(ns))) ns++
  if (ns === 32) return plain
  const groups = candidates(text, ns)
  if (!groups.length) return plain
  const spans = groups.flatMap((g) => g.positions.map((pos) => ({ pos, tag: g.tag, end: pos + g.width })))
  spans.sort((a, b) => a.pos - b.pos)
  const out = [MAGIC + '1 ' + ns + ' ' + data.length + ' ' + groups.length + ' ' + digest(data) + '\n']
  for (const g of groups) out.push(g.entry)
  out.push('---\n')
  let cursor = 0
  for (const span of spans) {
    out.push(text.slice(cursor, span.pos), span.tag)
    cursor = span.end
  }
  out.push(text.slice(cursor))
  const encoded = out.join('')
  if (Buffer.byteLength(encoded) >= data.length) return plain
  const after = tokens(encoded)
  if (after >= before) return plain
  const packet = Buffer.from(encoded)
  // Including the table, markers and checksum, this packet is both shorter and reversible.
  requireOK(unpack(packet).equals(data), 'Internal round-trip check failed')
  return { data: packet, folded: true, blocks: groups.length, references: spans.length, before, after }
}

export function unpack(data) {
  const text = decode(data)
  if (!text.startsWith(MAGIC)) return data
  let cursor = 0
  function line() {
    const end = data.indexOf(10, cursor)
    requireOK(end >= cursor && end - cursor < 128, 'Invalid packet line')
    const result = decoder.decode(data.subarray(cursor, end))
    cursor = end + 1
    return result
  }
  const head = /^#!chunk-fold\/1 (\d{1,2}) (\d{1,7}) (\d{1,4}) ([\w-]{43})$/.exec(line())
  requireOK(head, 'Invalid chunk-fold header')
  const ns = Number(head[1]),
    size = Number(head[2]),
    count = Number(head[3])
  requireOK(ns < 32 && size <= MAX && count >= 1 && count <= maxBlocks, 'Packet exceeds permitted bounds')
  const dict = []
  for (let i = 1; i <= count; i++) {
    const spec = line().split(' ')
    requireOK(
      spec.length === 2 && spec[0] === label(ns, i) && /^\d{1,7}$/.test(spec[1]),
      'Invalid block descriptor',
    )
    const length = Number(spec[1])
    requireOK(
      length > 0 && cursor + length < data.length && data[cursor + length] === 10,
      'Invalid block length',
    )
    const value = data.subarray(cursor, cursor + length)
    requireOK(!decoder.decode(value).includes(prefix(ns)), 'Nested reference not allowed')
    dict.push(value)
    cursor += length + 1
  }
  requireOK(line() === '---', 'Missing body')
  const key = Buffer.from(prefix(ns)),
    result = Buffer.alloc(size)
  let used = 0,
    refs = 0
  function append(chunk) {
    requireOK(used + chunk.length <= size, 'Expansion exceeds declared size')
    chunk.copy(result, used)
    used += chunk.length
  }
  while (cursor < data.length) {
    const pos = data.indexOf(key, cursor)
    if (pos === -1) {
      append(data.subarray(cursor))
      break
    }
    append(data.subarray(cursor, pos))
    const from = pos + key.length,
      end = data.indexOf(125, from)
    requireOK(end > from && end - from <= 4 && ++refs <= maxParts, 'Malformed reference')
    const id = decoder.decode(data.subarray(from, end))
    requireOK(/^[1-9]\d*$/.test(id) && Number(id) <= count, 'Unknown reference')
    append(dict[Number(id) - 1])
    cursor = end + 1
  }
  requireOK(used === size && digest(result) === head[4], 'Content length or checksum mismatch')
  return result
}

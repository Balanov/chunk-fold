// Shared by Node and the offline replay. No filesystem access, inference, or hidden answer key.
export function groupEvents(events, namespace) {
  const bySignature = new Map()
  for (const [index, event] of events.entries()) {
    const { command, exit_code, stdout = '', stderr = '' } = event.row
    // PID, occurrence order and other context stay addressable; neither labels nor timestamps are used as a similarity score.
    const key = JSON.stringify([command, exit_code, stdout, stderr])
    let group = bySignature.get(key)
    if (!group) {
      group = { members: [], first: event }
      bySignature.set(key, group)
    }
    event.id = namespace + ':' + (index + 1)
    group.members.push(index)
  }
  return [...bySignature.values()]
}

// This simple baseline sees the summary only. It has no access to the generator, source logs or labels.
export function requestFor(summary) {
  const rare = summary.groups.filter((g) => g.count === 1)
  if (rare.length !== 1 || summary.events < 2) return null
  return { name: 'read_event', id: rare[0].id }
}
export function respond(index, request) {
  if (
    !request ||
    Object.keys(request).length !== 2 ||
    request.name !== 'read_event' ||
    typeof request.id !== 'string'
  )
    throw Error('Invalid request')
  const [ns, key] = request.id.split(':')
  if (ns !== index.namespace || !/^[1-9]\d{0,3}$/.test(key)) throw Error('Invalid event ID')
  const event = index.events[Number(key) - 1]
  if (!event || event.id !== request.id) throw Error('Unknown event ID')
  return { id: event.id, record: event.record }
}

// Exactly one complete event per physical line; keep the original delimiters for retrieval.
export function parseEvents(data) {
  if (data.byteLength > 4 * 1024 * 1024) throw Error('Maximum input size: 4 MiB')
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    throw Error('Use a UTF-8 JSONL file')
  }
  const events = []
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|[\r\n]|$)/g)) {
    const record = match[0]
    if (!record) continue
    if (events.length >= 4096) throw Error('At most 4096 events per batch')
    let row
    try {
      row = JSON.parse(events.length ? record : record.replace(/^\uFEFF/, ''))
    } catch {
      throw Error('Invalid JSON at event ' + (events.length + 1))
    }
    if (
      !row ||
      !Number.isSafeInteger(row.pid) ||
      row.pid < 0 ||
      typeof row.command !== 'string' ||
      !Number.isSafeInteger(row.exit_code) ||
      !['stdout', 'stderr'].every((k) => row[k] === undefined || typeof row[k] === 'string')
    )
      throw Error(
        'Expected pid, command, exit_code and optional string streams at event ' + (events.length + 1),
      )
    events.push({ row, record })
  }
  if (!events.length) throw Error('No events')
  return events
}

// Browser-only grouping adapter. Use the same byte-based handles as the CLI, without loading either model.
export async function localBatch(data) {
  const events = parseEvents(data)
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data))
  const namespace = Array.from(digest.subarray(0, 8), (n) => n.toString(16).padStart(2, '0')).join('')
  const groups = groupEvents(events, namespace)
  const request = requestFor({
    events: events.length,
    groups: groups.map((g) => ({ count: g.members.length, id: g.first.id })),
  })
  return { namespace, events, groups, request }
}

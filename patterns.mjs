// Compare a separate, typed key. Never replace text in an event, a packet or its exact index.
// Numeric literals outside explicit run metadata (HTTP codes, assertions, etc.) stay literal.
const dynamic =
  /^(?:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z)(?=[ \t])|\b(pid[ \t]{0,8}[:=#]?[ \t]{0,8}|run[-_#]|(?:run|request|trace|job)[_-]?id[ \t]{0,8}[:=][ \t]{0,8})(\d{1,20}|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|[\da-f]{16,64})(?![\w.-])/gim

const annotationSlots = new RegExp(
  dynamic.source + '|^(Time:[ \\t]{1,24})(\\d{1,8}(?:\\.\\d{1,9})?)(?= s$)',
  'gim',
)
function shape(text, field, variables, kind) {
  const slots = kind === 'diagnostic' && text.includes('##[error]') ? annotationSlots : dynamic
  const parts = []
  let start = 0
  for (const match of text.matchAll(slots)) {
    // Fall back to a literal field rather than allocating unbounded slot metadata.
    if (parts.length >= 256) return text
    const prefix = match[1] ?? match[3] ?? ''
    const offset = match.index + prefix.length
    const value = match[2] ?? match[4] ?? match[0]
    const type = match[3] ? 'duration' : prefix ? 'id' : 'timestamp'
    parts.push(text.slice(start, offset), { type })
    variables.push({ field, offset, type, value })
    start = offset + value.length
  }
  if (!parts.length) return text
  parts.push(text.slice(start))
  return parts
}

// Only these built-in labels can reach GitHub Markdown. They do not determine grouping.
function category(message) {
  if (/\b(?:timed? out|timeout|etimedout)\b/i.test(message)) return 'Timeout'
  if (/permission denied|\bEACCES\b/i.test(message)) return 'Permission denied'
  if (/cannot find module|no module named|modulenotfounderror|importerror/i.test(message))
    return 'Module load error'
  if (/missing environment variable|environment variable (?:is )?(?:missing|not set)/i.test(message))
    return 'Missing environment variable'
  if (/connection refused|\bECONNREFUSED\b/i.test(message)) return 'Connection refused'
  if (/assertionerror|\bassert\b|\bexpect\(/i.test(message)) return 'Assertion'
  if (/\btypeerror\b/i.test(message)) return 'Type error'
  if (/\bsyntaxerror\b/i.test(message)) return 'Syntax error'
  if (/constraint failed/i.test(message)) return 'Constraint failure'
  if (/MCP server closed stdio/i.test(message)) return 'Closed MCP stream'
  if (/process completed with exit code|final attempt failed/i.test(message)) return 'Process exit'
  return 'Other diagnostic'
}

export function patternGroups(events, details = false) {
  const patterns = new Map()
  for (const { row, id, kind = 'event', messages } of events) {
    const fields = messages ?? [row.stdout ?? '', row.stderr ?? '']
    const variables = []
    const key = JSON.stringify([
      kind,
      row.command,
      row.exit_code,
      fields.map((s, i) => shape(s, i, variables, kind)),
    ])
    let pattern = patterns.get(key)
    if (!pattern) {
      pattern = { kind, category: category(fields.join('\n')), count: 0, variants: new Map() }
      patterns.set(key, pattern)
    }
    pattern.count++
    const exact = JSON.stringify(fields)
    if (!pattern.variants.has(exact))
      pattern.variants.set(exact, {
        ids: [],
        ...(details ? { command: row.command, exitCode: row.exit_code, fields, variables } : {}),
      })
    pattern.variants.get(exact).ids.push(id)
  }
  return [...patterns.values()]
    .map(({ variants, ...p }) => ({ ...p, exactVariants: variants.size, variants: [...variants.values()] }))
    .sort((a, b) => b.count - a.count)
}

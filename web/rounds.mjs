import { groupEvents, requestFor } from '../decision.mjs'

// A direct link always opens the same captured incident. Otherwise start anywhere in the deck.
export function resolveCase(cases, key, random = Math.random()) {
  const linked = cases.findIndex((c) => c.key === key)
  return linked >= 0 ? linked : Math.floor(random * cases.length)
}
export function nextCase(n, total) {
  return (n + 1) % total
}

// No outlier ordinal, labels or predicted cause are used in the selection.
export function openCase(c) {
  const { outputs, events, proof } = c
  const raw =
    c.raw ??
    events
      .map(
        ([pid, i]) =>
          JSON.stringify({
            pid,
            command: 'node --no-warnings -',
            exit_code: 1,
            stdout: '',
            stderr: outputs[i],
          }) + '\n',
      )
      .join('')
  const items = raw.match(/[^\n]+\n?/g).map((record) => ({ record, row: JSON.parse(record) }))
  const groups = groupEvents(items, proof.namespace)
  const index = { events: items, namespace: proof.namespace }
  const request = requestFor({
    events: items.length,
    groups: groups.map((g) => ({ count: g.members.length, id: g.first.id })),
  })
  if (!request || request.id !== proof.run.request.id || items.length !== 100 || groups.length !== 2)
    throw Error('Capture mismatch: ' + c.key)
  const outlier = items.findIndex((e) => e.id === request.id)
  if (items[outlier].record !== proof.run.response.record) throw Error('Original mismatch: ' + c.key)
  const countById = new Map(groups.flatMap((g) => g.members.map((i) => [i, g.members.length])))
  return { raw, items, groups, index, request, outlier, countById, proof, t: proof.run.tokens }
}

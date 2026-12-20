// No network or storage. File bytes are decoded directly; text pasted into a textarea uses browser newlines.
const lab = $('lab'),
  editor = $('jsonl'),
  sourceFile = $('file'),
  groupsList = $('group-select'),
  eventsList = $('event-select')
const limit = 4 * 1024 * 1024
let batch = null,
  chosen = null,
  revision = 0
function message(error = '') {
  $('error').hidden = !error
  $('error').textContent = error
}
function clearResult() {
  batch = null
  chosen = null
  groupsList.replaceChildren()
  eventsList.replaceChildren()
  $('local-streams').replaceChildren()
  for (const id of ['local-id', 'original', 'reason', 'outcome', 'counts']) $(id).textContent = ''
  $('record').hidden = true
  $('save-one').hidden = true
  $('record').querySelector('details').open = false
}
function forget() {
  revision++
  clearResult()
  message()
  editor.value = ''
  sourceFile.value = ''
  $('file-note').textContent = ''
  $('analyze').disabled = false
  $('start-local').hidden = false
  $('local-result').hidden = true
  lab.scrollTop = 0
}
function openLab() {
  forget()
  lab.showModal()
}
$('again').onclick = openLab
$('local-more').onclick = openLab
$('exit-lab').onclick = () => lab.close()
lab.addEventListener('close', forget)
for (const id of ['clear', 'new-batch'])
  $(id).onclick = () => {
    forget()
    editor.focus()
  }
function changed() {
  revision++
  message()
  $('analyze').disabled = false
}
editor.oninput = () => {
  changed()
  sourceFile.value = ''
  $('file-note').textContent = ''
}
sourceFile.onchange = () => {
  changed()
  const file = sourceFile.files[0]
  if (!file) {
    $('file-note').textContent = ''
    return
  }
  if (file.size > limit) {
    sourceFile.value = ''
    $('file-note').textContent = ''
    message('Maximum input size: 4 MiB. Choose a smaller file.')
    return
  }
  editor.value = ''
  $('file-note').textContent = file.name + ' · ' + fmt(file.size) + ' bytes selected'
}
$('sample').onclick = () => {
  forget()
  editor.value = [41, 42, 43]
    .map((pid) =>
      JSON.stringify({ pid, command: 'sync', exit_code: 1, stderr: pid === 42 ? 'disk full' : 'timeout' }),
    )
    .join('\n')
  $('analyze').focus()
}
function option(value, label) {
  const o = render('option', label)
  o.value = value
  return o
}
function inspectLocal() {
  const id = eventsList.value
  if (!batch || !id) return
  chosen = respond(batch, { name: 'read_event', id })
  const item = batch.events[Number(id.split(':')[1]) - 1].row
  $('local-id').textContent = 'Event #' + id.split(':')[1] + ' · exit ' + item.exit_code + ' · ' + id
  const streams = $('local-streams')
  streams.replaceChildren()
  for (const key of ['stderr', 'stdout', 'command']) {
    if (key === 'command' || item[key]) streams.append(render('h3', key), render('pre', item[key]))
  }
  $('original').textContent = chosen.record
  $('record').hidden = false
  $('save-one').hidden = false
}
function selectGroup() {
  if (!batch || groupsList.value === '') return
  const group = batch.groups[Number(groupsList.value)]
  const entries = group.members.map((n) => option(batch.events[n].id, 'Event #' + (n + 1)))
  eventsList.replaceChildren(...entries)
  eventsList.disabled = false
  inspectLocal()
}
groupsList.onchange = selectGroup
eventsList.onchange = inspectLocal
$('save-one').onclick = () => {
  if (chosen) download('event-' + chosen.id.split(':')[1] + '.jsonl', chosen.record)
}
function results(data) {
  clearResult()
  batch = data
  const { events, groups, request } = batch
  const sorted = groups.map((g, i) => ({ g, i })).sort((a, b) => a.g.members.length - b.g.members.length)
  const singles = sorted.filter((x) => x.g.members.length === 1).length
  $('counts').textContent =
    fmt(events.length) +
    ' event' +
    (events.length === 1 ? '' : 's') +
    ' · ' +
    fmt(groups.length) +
    ' exact group' +
    (groups.length === 1 ? '' : 's')
  const match = request ? sorted.find((x) => x.g.first.id === request.id) : null
  $('outcome').textContent = match ? 'One outlier: event #' + (match.g.members[0] + 1) : 'No single outlier'
  $('reason').textContent = match
    ? 'Only this event has no exact match. Choose a group below to compare records.'
    : events.length === 1
      ? 'One event is not enough to compare. Select its group to inspect it.'
      : singles > 1
        ? singles + ' events have no match. Pick a group to inspect; none was selected automatically.'
        : 'Every group repeats. Choose a group to inspect its records.'
  if (!match) {
    const choose = option('', 'Select a group')
    choose.disabled = true
    choose.selected = true
    groupsList.append(choose)
    eventsList.disabled = true
  }
  for (const { g, i } of sorted)
    groupsList.append(
      option(i, g.members.length + '× · first #' + (g.members[0] + 1) + ' · exit ' + g.first.row.exit_code),
    )
  if (match) {
    groupsList.value = String(match.i)
    selectGroup()
  }
  $('start-local').hidden = true
  $('local-result').hidden = false
  $('local-focus').focus({ preventScroll: true })
  lab.scrollTop = 0
}
$('analyze').onclick = async () => {
  const gen = ++revision
  message()
  $('analyze').disabled = true
  try {
    const file = sourceFile.files[0]
    if (!file && !editor.value.trim()) throw Error('Paste JSONL or choose a file first.')
    if ((file ? file.size : editor.value.length) > limit) throw Error('Maximum input size: 4 MiB')
    const bytes = file ? new Uint8Array(await file.arrayBuffer()) : new TextEncoder().encode(editor.value)
    if (gen !== revision) return
    const index = await localBatch(bytes)
    if (gen !== revision) return
    sourceFile.value = ''
    editor.value = ''
    $('file-note').textContent = ''
    results(index)
  } catch (e) {
    if (gen === revision)
      message(
        e.name === 'Error'
          ? e.message
          : 'Could not read this batch. Use an up-to-date browser and UTF-8 JSONL.',
      )
  } finally {
    if (gen === revision) $('analyze').disabled = false
  }
}

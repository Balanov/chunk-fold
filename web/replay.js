'use strict'
const $ = (id) => document.getElementById(id)
const render = (tag, text) => {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
const fmt = (value) => value.toLocaleString('en-US')
const { raw, proof, checks, licenses, foldExample } = JSON.parse($('run').textContent)
const items = raw.match(/[^\n]+\n?/g).map((record) => ({ record, row: JSON.parse(record) }))
const groups = groupEvents(items, proof.namespace)
const index = { events: items, namespace: proof.namespace }
const replaySummary = {
  ...proof.run.summary,
  groups: groups.map((group) => ({ count: group.members.length, id: group.first.id })),
}
const request = requestFor(replaySummary)
if (!request || request.id !== proof.run.request.id) throw Error('Capture mismatch')
const grid = $('grid'),
  panel = document.querySelector('.panel')
const ids = new Map(items.map((it, i) => [it.id, i]))
const outlier = ids.get(request.id)
const countById = new Map(groups.flatMap((group) => group.members.map((i) => [i, group.members.length])))
let current = null,
  selection = null,
  order = items.map((_, i) => i)
const initLead = $('lead').textContent
function showPosition(i) {
  $('hover').textContent =
    i == null ? '100 records' : 'Event #' + (i + 1) + ' · exit ' + items[i].row.exit_code
}
function focusCard(el) {
  const last = grid.querySelector('[tabindex="0"]')
  if (last) last.tabIndex = -1
  el.tabIndex = 0
}
function draw() {
  grid.replaceChildren()
  order.forEach((i, idx) => {
    const b = render('button', String(i + 1).padStart(3, '0'))
    b.className = 'cell'
    b.dataset.row = i
    b.tabIndex = idx === 0 ? 0 : -1
    b.setAttribute('aria-label', 'Event ' + (i + 1) + ', exit code ' + items[i].row.exit_code)
    b.setAttribute('aria-pressed', 'false')
    b.addEventListener('mouseenter', () => showPosition(i))
    b.addEventListener('mouseleave', () => showPosition(current))
    b.addEventListener('focus', () => {
      focusCard(b)
      showPosition(i)
    })
    b.addEventListener('blur', () => showPosition(current))
    b.addEventListener('click', () => choose(i))
    grid.append(b)
  })
}
grid.addEventListener('keydown', (event) => {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -10, ArrowDown: 10 }[event.key]
  if (!step) return
  event.preventDefault()
  const idx = Array.from(grid.children).indexOf(event.target)
  grid.children[Math.min(99, Math.max(0, idx + step))].focus()
})
function choose(i) {
  current = i
  const picked = i !== null,
    rare = i === outlier
  selection = picked ? respond(index, rare ? request : { name: 'read_event', id: items[i].id }) : null
  if (rare && selection.record !== proof.run.response.record) throw Error('Original record mismatch')
  const actual = picked ? JSON.parse(selection.record) : null
  const row = picked ? grid.querySelector('[data-row="' + i + '"]') : null
  for (const b of grid.children) b.setAttribute('aria-pressed', String(b === row))
  if (row) focusCard(row)
  panel.classList.toggle('found', rare)
  $('title').replaceChildren(
    document.createTextNode(!picked ? '100 failures.' : rare ? 'One missing' : 'Another'),
    document.createElement('br'),
    render('em', !picked ? 'One outlier.' : rare ? 'email.' : 'duplicate.'),
  )
  $('lead').textContent = !picked
    ? initLead
    : rare
      ? 'Event #' +
        (i + 1) +
        ' had no email address. The other 99 tried to insert one that already existed. Both failures had the same exit code.'
      : 'Event #' +
        (i + 1) +
        ' tried to insert an email already in the database. Its output matches ' +
        (countById.get(i) - 1) +
        ' other records.'
  $('clue').hidden = !picked
  $('clue').textContent = picked ? actual.stderr.split('\n')[0] : ''
  $('find').querySelector('span').textContent = rare ? 'Inspect original' : 'Find the outlier'
  $('again').hidden = !picked
  $('extra').textContent = !picked ? 'Try your own logs' : rare ? 'Reset' : 'Inspect original'
  $('note').textContent = !picked
    ? 'Select a tile to inspect a log, or let Chunk Fold find the exception.'
    : rare
      ? 'One read_event call returned the full original, including the stack.'
      : '99 of 100 · Same command, streams and exit code.'
  $('exit').textContent = rare ? '1 ORIGINAL RETRIEVED' : 'EXIT 1 × 100'
  showPosition(i)
}
$('find').onclick = () => {
  if (current === outlier) return inspect(current)
  choose(outlier)
  const picked = grid.querySelector('[aria-pressed="true"]')
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    picked.animate([{ transform: 'scale(1.46)' }, { transform: 'scale(1.04)' }], {
      duration: 420,
      easing: 'ease-out',
    })
}
$('extra').onclick = () => {
  if (current === null) return openLab()
  if (current === outlier) choose(null)
  else inspect(current)
}
$('shuffle-btn').onclick = () => {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  draw()
  choose(null)
  $('note').textContent = 'Tiles shuffled. Each number still points to the same original log.'
}
function show(title, nodes) {
  $('dialog-title').textContent = title
  $('details').replaceChildren(...nodes)
  $('modal').showModal()
  $('modal').scrollTop = 0
}
$('close').onclick = () => $('modal').close()
function inspect(i) {
  // The details view reuses the original returned by the one selection call.
  const item = items[i],
    resp = selection
  const group = groups.findIndex((g) => g.members.includes(i))
  const v = proof.verdict[group],
    c = proof.consoleNN[group]
  const save = render('button', 'Save original JSONL ↘')
  save.className = 'text'
  save.onclick = () => download('event-' + (i + 1) + '.jsonl', resp.record)
  show('Event #' + (i + 1) + (i === outlier ? ' · Missing email' : ' · Duplicate email'), [
    render(
      'p',
      'Exit ' +
        item.row.exit_code +
        ' · ' +
        countById.get(i) +
        (countById.get(i) === 1 ? ' matching event.' : ' matching events.') +
        ' Source PID: ' +
        item.row.pid +
        '. Commands in logs are never executed.',
    ),
    render('h3', 'Original stderr'),
    render('pre', item.row.stderr),
    render('h3', 'Recorded classifier output'),
    render(
      'p',
      'Verdict: ' +
        v.label +
        ' (' +
        (100 * v.confidence).toFixed(1) +
        '%). console-nn: ' +
        c.status +
        ', ' +
        c.chunks +
        ' chunks, highest-severity line ' +
        c.focusLine +
        '.',
    ),
    render('h3', 'Exact record returned by read_event'),
    render('pre', resp.record),
    save,
  ])
}
const t = proof.run.tokens
$('raw').textContent = fmt(t.raw)
$('total').textContent = fmt(t.total)
for (const [title, n] of [
  ['Full JSONL batch', t.raw],
  ['Reversible packet', proof.lossless.tokens],
  ['First lines only', checks.firstLinesOnlyTokens],
  ['Index + one read', t.total],
]) {
  const row = render('div', '')
  row.className = 'bar'
  const rail = render('div', '')
  rail.className = 'rail'
  const bar = render('i', '')
  bar.style.width = (100 * n) / t.raw + '%'
  rail.append(bar)
  row.append(render('span', title), rail, render('strong', fmt(n)))
  $('bars').append(row)
}
$('calculation').textContent =
  t.summary + ' index + ' + t.request + ' request + ' + t.response + ' response = ' + t.total + ' tokens'
$('wire').onclick = () => {
  const nodes = [
    render(
      'p',
      'The index shows group sizes and IDs, not error messages. Only one group has a single member. Its record explains that failure; the other 99 logs stay local.',
    ),
  ]
  for (const [name, field] of [
    ['Index', 'summary'],
    ['Request', 'request'],
    ['Response', 'response'],
  ])
    nodes.push(
      render('h3', name + ' · ' + t[field] + ' tokens'),
      render('pre', JSON.stringify(proof.run[field])),
    )
  nodes.push(
    render(
      'p',
      'Each message is counted as compact JSON plus a newline. Moving the outlier through this same batch gave ' +
        checks.exchangeTokenRange.join('–') +
        ' tokens.',
    ),
  )
  show('One read, step by step', nodes)
}
function labels(set, key) {
  const counts = new Map()
  set.forEach((record, i) =>
    counts.set(record[key], (counts.get(record[key]) || 0) + groups[i].members.length),
  )
  return [...counts].map(([label, n]) => label + ' × ' + n).join(', ')
}
$('verdict').textContent = labels(proof.verdict, 'label')
$('console').textContent = labels(proof.consoleNN, 'status')
const sizes = groups.map((g) => g.members.length).sort((a, b) => b - a)
$('split-counts').textContent = sizes[0] + ' matching · ' + sizes[1] + ' different'
$('sample-stack').textContent = foldExample.stack
$('stack-tag').textContent = foldExample.tag
$('stack-bytes').textContent = foldExample.bytes.map(fmt).join(' → ') + ' bytes'
for (const [i, entry] of foldExample.entries.entries()) {
  const tr = render('tr', '')
  tr.append(
    render('td', '#' + (i + 1)),
    render('td', String(entry.exit)),
    render('td', foldExample.tag),
    render('td', entry.cause),
  )
  $('fold-rows').append(tr)
}
function download(filename, s) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([s], { type: 'application/octet-stream' }))
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
$('save').onclick = () => download('workers.jsonl', raw)
$('evidence').onclick = () => download('proof.json', JSON.stringify(proof, null, 2) + '\n')
$('legal').onclick = () =>
  show('Credits & licenses', [
    render(
      'p',
      'Experiment: Anton Balanov. Classification: Balanov/verdict and zerettezer/console-nn (CPU int8, LiteRT). Measurements: gpt-tokenizer 4.1.2, o200k_base.',
    ),
    ...Object.entries(licenses).flatMap(([k, v]) => [render('h3', k), render('pre', v)]),
  ])
draw()
choose(null)

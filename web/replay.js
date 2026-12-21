'use strict'
const $ = (id) => document.getElementById(id)
const render = (tag, text) => {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
const fmt = (value) => value.toLocaleString('en-US')
const { cases, checks, licenses, foldExample } = JSON.parse($('run').textContent)
const grid = $('grid'),
  panel = document.querySelector('.panel')
let at, active, raw, proof, items, groups, index, request, outlier, countById, t
let current = null,
  selection = null
const caseURL = () => 'https://balanov.github.io/chunk-fold/?case=' + active.key
function setCase(n, updateURL = true) {
  const c = cases[n]
  const round = openCase(c)
  at = n
  active = c
  ;({ raw, proof, items, groups, index, request, outlier, countById, t } = round)
  if ($('modal').open) $('modal').close()
  $('case-menu').value = c.key
  for (const anchor of document.querySelectorAll('.case-links a')) {
    if (new URL(anchor.href).searchParams.get('case') === c.key) anchor.setAttribute('aria-current', 'true')
    else anchor.removeAttribute('aria-current')
  }
  $('case-no').textContent = 'Case ' + (n + 1) + ' / ' + cases.length
  $('case-cost').textContent = c.name + ' · o200k_base'
  $('case-story').textContent =
    c.story +
    ' Each of the 100 Node processes exited with code 1. These are recorded results; no model is running in your browser.'
  $('class-text').textContent =
    c.key === 'config'
      ? 'Verdict marked 99 builds as blocked and one as a failure. console-nn marked all 100 as failed. The labels give you a status, not a diagnosis.'
      : 'Verdict checks the command, exit code and output. console-nn reads the console text. Both flagged all 100 jobs as failures. A status alone does not tell you which error was unusual.'
  $('case-link').textContent = 'Copy case link'
  $('manual-link').hidden = true
  $('manual-link').value = ''
  if (updateURL && location.protocol !== 'file:') {
    const target = new URL(location.href)
    target.searchParams.set('case', c.key)
    target.hash = ''
    history.replaceState(null, '', target)
  }
  renderCost()
  draw()
  choose(null)
}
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
  items.forEach((_, i) => {
    const b = render('button', String(i + 1).padStart(3, '0'))
    b.className = 'cell'
    b.dataset.row = i
    b.tabIndex = i === 0 ? 0 : -1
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
  const narrative = rare ? active.rare : active.common
  $('title').classList.toggle('overview', !picked)
  $('title').replaceChildren(
    document.createTextNode(picked ? narrative[0] : 'Group repeats.'),
    document.createElement('br'),
    render('em', picked ? narrative[1] : 'Keep originals.'),
  )
  $('lead').textContent = picked
    ? narrative[2].replace('#N', '#' + (i + 1))
    : active.name + ': 99 jobs returned the same error. One differed. Chunk Fold groups matching output locally and keeps every log available by ID.'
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
$('next-case').onclick = () => setCase(nextCase(at, cases.length))
$('case-menu').onchange = (e) => setCase(resolveCase(cases, e.target.value))
$('case-link').onclick = async () => {
  const link = caseURL()
  try {
    await navigator.clipboard.writeText(link)
    if (link === caseURL()) $('case-link').textContent = 'Link copied'
  } catch {
    if (link === caseURL()) {
      const el = $('manual-link')
      el.value = link
      el.hidden = false
      el.focus()
      el.select()
    }
  }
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
  save.onclick = () => download(active.key + '-event-' + (i + 1) + '.jsonl', resp.record)
  show('Event #' + (i + 1) + ' · ' + active.name, [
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
function renderCost() {
  $('bars').replaceChildren()
  $('raw').textContent = fmt(t.raw)
  $('total').textContent = fmt(t.total)
  for (const [title, n] of [
    ['Full JSONL batch', t.raw],
    ['Reversible packet', proof.lossless.tokens],
    ['First lines only', active.firstLines],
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
  panel.classList.toggle('mixed-labels', new Set(proof.verdict.map((v) => v.label)).size > 1)
  $('verdict').textContent = labels(proof.verdict, 'label')
  $('console').textContent = labels(proof.consoleNN, 'status')
  const sizes = groups.map((g) => g.members.length).sort((a, b) => b - a)
  $('split-counts').textContent = sizes[0] + ' matching · ' + sizes[1] + ' different'
}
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
      'Each message is counted as compact JSON plus a newline.' +
        (active.key === 'sqlite'
          ? ' Moving the outlier through all 100 positions of this SQLite batch gave ' +
            checks.exchangeTokenRange.join('–') +
            ' tokens.'
          : ''),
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
$('save').onclick = () => download(active.key + '-workers.jsonl', raw)
$('evidence').onclick = () => download(active.key + '-proof.json', JSON.stringify(proof, null, 2) + '\n')
$('legal').onclick = () =>
  show('Credits & licenses', [
    render(
      'p',
      'Experiment: Anton Balanov. Classification: Balanov/verdict and zerettezer/console-nn (CPU int8, LiteRT). Measurements: gpt-tokenizer 4.1.2, o200k_base.',
    ),
    ...Object.entries(licenses).flatMap(([k, v]) => [render('h3', k), render('pre', v)]),
  ])
for (const c of cases) {
  const opt = render('option', c.name)
  opt.value = c.key
  $('case-menu').append(opt)
}
setCase(resolveCase(cases, new URL(location.href).searchParams.get('case')), false)

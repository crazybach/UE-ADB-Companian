// Report site of the static mesh check. Works from the disk (file://), so everything is loaded with <script> and <img>.
// meshRuns comes from web/runs.js; a run's data.js sets meshData.
'use strict'
const { values, change, compareAsset } = globalThis.meshCompare
const MODES = { after: 'Current', before: 'Previous', diff: 'Difference' }
const $ = (id) => document.getElementById(id)
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
const url = (run, file) => escape(`${run.id}/${file}`.split('/').map(encodeURIComponent).join('/').replace(/^\.\//, ''))
const count = (value) => (value == null ? '–' : Math.round(value).toLocaleString('en-US'))
const length = (cm) => (cm == null ? '–' : Math.abs(cm) >= 100 ? `${(cm / 100).toFixed(2)} m` : `${cm.toFixed(1)} cm`)
const FORMAT = { cost: count, number: count, cm: length, text: (value) => escape(value ?? '–') }
const when = (run) => new Date(run.createdAt).toLocaleString('sv-SE').slice(0, 16)
const runName = (run) => `Build ${run.buildId} · ${when(run)}`
const runs = [...meshRuns].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
const state = { current: null, previous: null, items: [], mode: 'after', tolerance: 40, sort: 'list', show: 'all', search: '', detail: null, cut: 50, detailMode: 'slider' }

// ── Loading ───────────────────────────────────────────────

const loaded = new Map()
let queue = Promise.resolve()
/** One after the other, because every data.js sets the same variable. */
function load(run) {
  if (!loaded.has(run.id)) {
    loaded.set(run.id, queue = queue.then(() => new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = `${run.id}/data.js`.split('/').map(encodeURIComponent).join('/')
      script.onload = () => resolve({ ...window.meshData, run })
      script.onerror = () => reject(new Error(`The data of ${runName(run)} is missing. Was its folder moved or deleted?`))
      document.head.append(script)
    })))
    queue = queue.catch(() => undefined)
  }
  return loaded.get(run.id)
}

/** #<current run>[/vs/<previous run>], so a view can be bookmarked. */
function readAddress() {
  const [current, previous] = decodeURIComponent(location.hash.slice(1)).split('/vs/')
  const find = (id) => runs.find((run) => run.id.toLowerCase() === (id || '').toLowerCase()) || null
  state.current = find(current) || state.current || runs[0]
  state.previous = find(previous)
}

function go(current, previous) {
  const hash = `#${encodeURI(current.id)}${previous ? `/vs/${encodeURI(previous.id)}` : ''}`
  if (location.hash === hash) void show()
  else location.hash = hash
}

let showing = 0
async function show() {
  const id = ++showing
  drawBar()
  try {
    const [current, previous] = await Promise.all([load(state.current), state.previous && load(state.previous)])
    if (id === showing) drawPage(current, previous)
  } catch (error) {
    if (id === showing) $('page').innerHTML = `<p class="empty">${escape(error.message)}</p>`
  }
}

// ── Numbers ───────────────────────────────────────────────

/** "▲ +120 (+4.1%)". Red costs more, green less; blue is a change that is neither. */
function deltaText(type, before, after) {
  if (before == null || after == null) return ''
  const delta = change(type, before, after)
  if (!delta) return '<span class="delta same" title="No change">=</span>'
  if (type === 'text') return '<span class="delta other">changed</span>'
  const sign = delta.direction > 0 ? '+' : '−'
  const percent = delta.ratio == null ? '' : ` (${sign}${Math.abs(delta.ratio * 100).toFixed(1)}%)`
  return `<span class="delta ${delta.tone}">${delta.direction > 0 ? '▲' : '▼'} ${sign}${FORMAT[type](Math.abs(delta.difference))}${percent}</span>`
}

/** The value, or "old → new ▲ change" in a comparison. A value that only one build has shows the other as –. */
function cell(item, key) {
  const { type, value } = item.now.get(key) ?? item.old.get(key) ?? { type: 'text', value: null }
  const after = item.now.has(key) ? value : null
  if (!state.previous || !item.before || item.before.status !== 'ok' || item.after?.status !== 'ok') return FORMAT[type](value)
  const before = item.old.get(key)?.value ?? null
  if (before === after) return `${FORMAT[type](after)} ${deltaText(type, before, after)}`
  if (!change(type, before, after) && before != null && after != null) return `${FORMAT[type](after)} ${deltaText(type, before, after)}`
  return `<span class="old">${FORMAT[type](before)} →</span> ${FORMAT[type](after)} ${deltaText(type, before, after)}`
}

const total = (assets, pick) => assets.reduce((sum, asset) => sum + (pick(asset) ?? 0), 0)
const triangles = (asset) => asset?.lods[0]?.triangles ?? null
/** Relative change of the LOD0 triangles, or of the most changed number when they are equal. */
const weight = (item) => Math.max(0, ...item.result.changes.map((entry) => Math.abs(entry.ratio ?? 1)))

// ── Page ──────────────────────────────────────────────────

function drawBar() {
  const { current, previous } = state
  const options = (selected) => runs.map((run, index) => (
    `<option value="${escape(run.id)}"${run === selected ? ' selected' : ''}>${escape(`${run.branch} · ${runName(run)}`)}${index === 0 ? ' (latest)' : ''} · ${run.assets} assets${run.passed ? '' : ' · incomplete'}</option>`)).join('')
  $('bar').innerHTML = `<h1>Static mesh check</h1>
${previous ? `<label><span>Previous</span><select id="previous">${options(previous)}</select></label>` : ''}
<label><span>${previous ? 'Current' : 'Build'}</span><select id="current">${options(current)}</select></label>
${previous ? '<button id="swap" title="Swap previous and current">⇄ Swap</button><button id="compare">Close comparison</button>'
    : `<button id="compare" class="primary"${runs.length < 2 ? ' disabled title="Needs two runs"' : ''}>Compare</button>`}`
  const find = (id) => runs.find((run) => run.id === id)
  $('current').onchange = (event) => go(find(event.target.value), previous)
  if (previous) {
    $('previous').onchange = (event) => go(current, find(event.target.value))
    $('swap').onclick = () => go(previous, current)
  }
  $('compare').onclick = () => {
    if (previous) return go(current, null)
    // The latest earlier run with the same number of assets, of another build if there is one.
    const score = (run) => (run.createdAt < current.createdAt ? 4 : 0) + (run.assets === current.assets ? 2 : 0) + (run.buildId !== current.buildId ? 1 : 0)
    return go(current, runs.filter((run) => run !== current).reduce((best, run) => (score(run) > score(best) ? run : best)))
  }
}

function pairUp(current, previous) {
  const old = new Map(previous?.assets.map((asset) => [asset.path, asset]))
  const pairs = current.assets.map((after) => [old.get(after.path) ?? null, after])
  const known = new Set(current.assets.map((asset) => asset.path))
  if (previous) pairs.push(...previous.assets.filter((asset) => !known.has(asset.path)).map((before) => [before, null]))
  const byKey = (asset) => new Map((asset ? values(asset) : []).map((value) => [value.key, value]))
  return pairs.map(([before, after], index) => ({
    index, before, after, asset: after ?? before, now: byKey(after), old: byKey(before),
    result: previous ? compareAsset(before, after) : { status: after.status, changes: [] },
  }))
}

function drawPage(current, previous) {
  const { run } = current
  state.items = pairUp(current, previous)
  state.show = 'all'
  if (state.sort === 'change' && !previous) state.sort = 'list'
  document.title = `${run.buildId}${previous ? ` vs ${previous.run.buildId}` : ''} · Static mesh check`
  const having = (status) => state.items.filter((item) => item.result.status === status)
  const about = (data, label) => `<p>${label ? `<small>${label}</small> ` : ''}<b>${escape(data.run.branch)} · build ${escape(data.run.buildId)}</b> · ${escape(data.device)} · ${escape(when(data.run))} · <span class="verdict${data.run.passed ? '' : ' bad'}"><b>${data.run.passed ? '✓ Complete' : '✕ Incomplete'}</b></span></p>`
  const problems = [...(previous?.problems || []).map((text) => `Previous: ${text}`), ...current.problems.map((text) => (previous ? `Current: ${text}` : text))]
  const tile = (label, value, note = '') => `<div class="tile"><span>${label}</span><strong>${value}</strong>${note}</div>`

  let tiles
  if (previous) {
    // Only assets of both builds, or a longer run would always look heavier.
    const both = state.items.filter((item) => ['same', 'changed'].includes(item.result.status))
    const sum = (label, pick) => {
      const [before, after] = [total(both.map((item) => item.before), pick), total(both.map((item) => item.after), pick)]
      return tile(label, `<span class="old">${count(before)} →</span> ${count(after)}`, deltaText('cost', before, after))
    }
    tiles = [
      tile('Changed assets', count(having('changed').length), `<small>${count(both.length)} compared, ${count(having('same').length)} the same</small>`),
      sum('LOD0 triangles', triangles),
      sum('LOD0 vertices', (asset) => asset.lods[0]?.vertices),
      tile('New / removed', `${count(having('added').length)} / ${count(having('removed').length)}`, '<small>in the current build</small>'),
      tile('Not compared', count(having('skipped').length), '<small>missing or failed</small>'),
    ]
  } else {
    const assets = having('ok').map((item) => item.after)
    const single = assets.filter((asset) => asset.lods.length === 1).length
    const noCollision = assets.filter((asset) => asset.collision?.kind === 'none').length
    const heaviest = assets.reduce((best, asset) => ((triangles(asset) ?? 0) > (triangles(best) ?? 0) ? asset : best), null)
    tiles = [
      tile('Assets checked', count(assets.length), `<small>${count(having('missing').length)} not in this build, ${count(having('failed').length)} failed</small>`),
      tile('LOD0 triangles', count(total(assets, triangles)), '<small>all checked assets</small>'),
      tile('Heaviest asset', count(triangles(heaviest)), `<small>${escape(heaviest?.name)}</small>`),
      tile('Only one LOD', count(single), '<small>assets without a lower LOD</small>'),
      tile('No simple collision', count(noCollision), '<small>assets without shapes</small>'),
    ]
  }

  $('page').innerHTML = `<div class="meta">${previous ? about(previous, 'Previous') : ''}${about(current, previous && 'Current')}</div>
${problems.length ? `<div class="panel problems"><b>Problems</b><ul>${problems.map((text) => `<li>${escape(text)}</li>`).join('')}</ul></div>` : ''}
${previous && previous.run.buildId === run.buildId ? '<div class="panel note">Both runs checked the same build, so any difference comes from the check and not from the assets.</div>' : ''}
<section class="tiles">${tiles.join('')}</section>
${previous ? changeTable() : heavyTable()}
<h2>Assets</h2><div class="tools" id="tools"></div><div id="assets"></div>
<h2>Setup and files</h2><div class="two">${[previous, current].filter(Boolean).map(setup).join('')}</div>`
  drawTools()
  drawAssets()
  setTolerance()
}

const jump = (item) => `<button class="link" data-asset="${item.index}">${escape(item.asset.name)}</button>`

function changeTable() {
  const rows = state.items.filter((item) => item.result.status === 'changed').sort((a, b) => weight(b) - weight(a))
  if (!rows.length) return '<h2>What changed</h2><div class="panel">Nothing. LODs, bounds and collision of all compared assets are the same.</div>'
  const line = (item, entry, first) => `<tr><td>${first ? jump(item) : ''}</td><td>${escape(entry.label)}</td><td>${FORMAT[entry.type](entry.before)}</td><td>${FORMAT[entry.type](entry.after)}</td><td>${deltaText(entry.type, entry.before, entry.after)}</td></tr>`
  return `<h2>What changed</h2><div class="scroll"><table><thead><tr><th>Asset</th><th>Value</th><th>Previous</th><th>Current</th><th>Change</th></tr></thead><tbody>${rows.slice(0, 100)
    .map((item) => item.result.changes.map((entry, index) => line(item, entry, index === 0)).join('')).join('')}</tbody></table></div>${rows.length > 100 ? `<p><small>The ${count(rows.length - 100)} other changed assets are in the list below.</small></p>` : ''}`
}

function heavyTable() {
  const rows = state.items.filter((item) => triangles(item.after) != null).sort((a, b) => triangles(b.after) - triangles(a.after)).slice(0, 10)
  if (!rows.length) return ''
  return `<h2>Heaviest assets</h2><div class="scroll"><table><thead><tr><th>Asset</th><th>LODs</th><th>LOD0 triangles</th><th>LOD0 vertices</th><th>Sections</th><th>Lowest LOD keeps</th></tr></thead><tbody>${rows.map((item) => {
    const { lods } = item.after
    const last = lods.at(-1).triangles
    return `<tr><td>${jump(item)}</td><td>${lods.length}</td><td>${count(lods[0].triangles)}</td><td>${count(lods[0].vertices)}</td><td>${count(lods[0].sections)}</td><td>${lods.length > 1 && last != null ? `${((last / lods[0].triangles) * 100).toFixed(0)}% of the triangles` : '–'}</td></tr>`
  }).join('')}</tbody></table></div>`
}

function setup(data) {
  const { run } = data
  return `<div class="panel"><h3>${escape(runName(run))}</h3><table class="info">
<tr><th>Assets</th><td>${count(data.assets.length)} of ${count(data.planned)}, ${escape(data.selection)}</td></tr>
<tr><th>Duration</th><td>${data.minutes} min</td></tr>
<tr><th>Camera</th><td>Fitted to the bounds, ${data.view.degrees}° down, yaw ${data.view.yaw}°</td></tr>
<tr><th>Engine</th><td>${escape(data.engine)}</td></tr>
<tr><th>Files</th><td><a href="${url(run, 'summary.csv')}">summary.csv</a> <small>one row per LOD</small><br><a href="${url(run, 'assets.jsonl')}">assets.jsonl</a> <small>all values</small><br><a href="${escape(`${run.id}/`)}">Folder</a> <small>${escape(run.id)}</small></td></tr></table></div>`
}

// ── Assets ────────────────────────────────────────────────

function drawTools() {
  const { previous, mode } = state
  const shows = previous
    ? { all: 'All assets', changed: 'Changed', same: 'Unchanged', added: 'New', removed: 'Removed', skipped: 'Not compared' }
    : { all: 'All assets', ok: 'Checked', missing: 'Not in this build', failed: 'Failed' }
  $('tools').innerHTML = `${previous ? `<div class="group" role="group" aria-label="Picture">${Object.entries(MODES).map(([value, label]) => `<button data-mode="${value}" aria-pressed="${value === mode}">${label}</button>`).join('')}</div>
<label title="How much a pixel may differ (sum of red, green and blue, 0 to 255 each) before it counts as different.">Tolerance <input id="tolerance" type="range" min="0" max="200" value="${state.tolerance}"><output id="tolerance-value"></output></label>` : ''}
<label>Show <select id="show">${Object.entries(shows).map(([value, label]) => `<option value="${value}">${label} (${count(value === 'all' ? state.items.length : state.items.filter((item) => item.result.status === value).length)})</option>`).join('')}</select></label>
<label>Order <select id="sort"><option value="list">Asset list</option><option value="triangles">Most triangles</option><option value="name">Name</option>${previous ? '<option value="change">Biggest change</option>' : ''}</select></label>
<input id="search" type="search" placeholder="Search name or path" aria-label="Search name or path" value="${escape(state.search)}">`
  $('show').value = state.show
  $('show').onchange = (event) => { state.show = event.target.value; drawAssets() }
  $('sort').value = state.sort
  $('sort').onchange = (event) => { state.sort = event.target.value; drawAssets() }
  $('search').oninput = (event) => { state.search = event.target.value; drawAssets() }
  if (previous) $('tolerance').oninput = (event) => { state.tolerance = Number(event.target.value); setTolerance() }
}

function setTolerance() {
  // red + green + blue above the tolerance becomes full red; half a step keeps equal values black.
  $('mismatch-matrix').setAttribute('values', `255 255 255 0 ${-(state.tolerance + 0.5)} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1`)
  if ($('tolerance-value')) $('tolerance-value').textContent = state.tolerance
  // Chromium does not repaint for a changed filter by itself. Off and on once for all pictures.
  document.body.classList.add('no-filter')
  void document.body.offsetWidth
  document.body.classList.remove('no-filter')
}

const image = (run, file, name = '') => `<img class="${name}" loading="lazy" decoding="async" draggable="false" src="${url(run, file)}" alt="">`
const viewsOf = (item) => [...new Set([...Object.keys(item.after?.images ?? {}), ...Object.keys(item.before?.images ?? {})])]
  .sort((a, b) => (a === 'Collision') - (b === 'Collision') || a.localeCompare(b, 'en', { numeric: true }))

function thumbnail(item, view) {
  const { current, previous, mode } = state
  const [before, after] = [item.before?.images[view], item.after?.images[view]]
  if (previous && mode === 'diff') {
    if (before && after) return `<span class="pics diff">${image(previous, before)}${image(current, after)}</span>`
    // New and removed: the one picture there is.
    return `<span class="pics">${before ? image(previous, before) : image(current, after)}</span>`
  }
  if (previous && mode === 'before') return before ? `<span class="pics">${image(previous, before)}</span>` : '<span class="missing">Not in the previous run</span>'
  return after ? `<span class="pics">${image(current, after)}</span>` : '<span class="missing">Not in the current run</span>'
}

const BADGES = { changed: ['other', 'Changed'], added: ['other', 'New'], removed: ['up', 'Removed'], same: ['same', 'No change'], skipped: ['same', 'Not compared'], missing: ['same', 'Not in this build'], failed: ['up', 'Failed'] }

function facts(item) {
  const lods = Array.from({ length: Math.max(item.after?.lods.length ?? 0, state.previous ? item.before?.lods.length ?? 0 : 0) }, (_, index) => index)
  const row = (label, content) => `<tr><th>${label}</th><td>${content}</td></tr>`
  const axes = (name) => `<div class="axes">${['X', 'Y', 'Z'].map((axis) => `<span><small>${axis}</small> ${cell(item, `${name}${axis}`)}</span>`).join('')}</div>`
  return `<div class="facts"><div><table><thead><tr><th>LODs: ${cell(item, 'lodCount')}</th><th>Triangles</th><th>Vertices</th><th>Sections</th></tr></thead><tbody>${lods.map((index) => (
    `<tr><td>LOD${index}</td>${['triangles', 'vertices', 'sections'].map((name) => `<td>${cell(item, `lod${index}.${name}`)}</td>`).join('')}</tr>`)).join('')}</tbody></table></div>
<div><table class="list">${row('Bounds size', axes('size'))}${row('Bounds centre', axes('centre'))}${row('Collision', `${cell(item, 'collision.shapes')}`)}${row('Shapes', cell(item, 'collision.count'))}${row('Complex vertices', cell(item, 'collision.complex'))}${row('Mode', cell(item, 'collision.mode'))}${row('Enabled', cell(item, 'collision.enabled'))}</table></div></div>`
}

function drawAssets() {
  const words = state.search.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = state.items.filter((item) => (state.show === 'all' || item.result.status === state.show) && words.every((word) => item.asset.path.toLowerCase().includes(word)))
  const order = {
    triangles: (a, b) => (triangles(b.asset) ?? -1) - (triangles(a.asset) ?? -1),
    name: (a, b) => a.asset.name.localeCompare(b.asset.name, 'en', { numeric: true }),
    change: (a, b) => weight(b) - weight(a),
  }[state.sort]
  if (order) shown.sort(order)
  $('assets').innerHTML = shown.map((item) => {
    const { asset, result } = item
    const [tone, label] = BADGES[result.status] ?? []
    const views = viewsOf(item)
    const note = [result.reason, asset.note].filter(Boolean).join('. ')
    return `<article id="asset-${item.index}"${views.length ? '' : ' class="short"'}><div class="head"><h3>${escape(asset.name)}</h3>${label ? `<span class="badge ${tone}">${label}</span>` : ''}${note ? `<span>${escape(note)}</span>` : ''}<small>${escape(asset.path.replace(/\.[^.]*$/, ''))}</small></div>
${views.length ? `<div class="shots">${views.map((view) => `<figure><button class="shot" data-view="${item.index}/${view}" aria-label="Open ${escape(`${asset.name} ${view}`)}">${thumbnail(item, view)}</button><figcaption>${view === 'Collision' ? 'Bounds (green) and collision' : view}</figcaption></figure>`).join('')}</div>${facts(item)}` : ''}</article>`
  }).join('') || '<p class="empty">No assets here.</p>'
}

// ── Detail ────────────────────────────────────────────────

const allViews = () => state.items.flatMap((item) => viewsOf(item).map((view) => ({ item, view, id: `${item.index}/${view}` })))

function drawDetail() {
  const { current, previous } = state
  const all = allViews()
  const { item, view } = all[state.detail]
  const before = previous && item.before?.images[view]
  const after = item.after?.images[view]
  const mode = before && after ? state.detailMode : before ? 'before' : 'after'
  const tags = `<span class="tag left">Previous · ${escape(previous?.buildId)}</span><span class="tag right">Current · ${escape(current.buildId)}</span>`
  const stage = {
    slider: () => `<span class="pics">${image(previous, before)}${image(current, after, 'after')}</span><input id="cut" type="range" min="0" max="100" step="0.1" value="${state.cut}" aria-label="Divider between previous and current"><span class="line"></span>${tags}`,
    diff: () => `<span class="pics diff">${image(previous, before)}${image(current, after)}</span>`,
    before: () => `<span class="pics">${image(previous, before)}</span>`,
    after: () => `<span class="pics">${image(current, after)}</span>`,
  }[mode]()
  $('detail').innerHTML = `<div class="top"><h3>${escape(item.asset.name)} <small>${view}</small></h3>
${before && after ? `<div class="group" role="group" aria-label="Picture">${Object.entries({ slider: 'Slider', ...MODES }).map(([value, label]) => `<button data-detail="${value}" aria-pressed="${value === mode}">${label}</button>`).join('')}</div>` : ''}
<button data-move="-1"${state.detail ? '' : ' disabled'}>‹ Back</button><button data-move="1"${state.detail < all.length - 1 ? '' : ' disabled'}>Next ›</button><button data-close>Close</button></div>
<div class="stage" style="--cut:${state.cut}%">${stage}</div>`
  if ($('cut')) {
    $('cut').oninput = (event) => {
      state.cut = Number(event.target.value)
      event.target.parentElement.style.setProperty('--cut', `${state.cut}%`)
    }
    $('cut').focus({ focusVisible: false })
  }
}

$('detail').addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (event.target === $('detail') || button?.hasAttribute('data-close')) return $('detail').close()
  if (button?.dataset.detail) state.detailMode = button.dataset.detail
  else if (button?.dataset.move) state.detail += Number(button.dataset.move)
  else return undefined
  return drawDetail()
})

$('page').addEventListener('click', (event) => {
  const target = event.target.closest('[data-view],[data-asset],[data-mode]')
  if (!target) return
  if (target.dataset.view) {
    state.detail = allViews().findIndex((entry) => entry.id === target.dataset.view)
    drawDetail()
    $('detail').showModal()
  } else if (target.dataset.mode) {
    state.mode = target.dataset.mode
    drawTools()
    drawAssets()
    setTolerance()
  } else {
    // The asset may be filtered out at the moment.
    Object.assign(state, { show: 'all', search: '' })
    drawTools()
    drawAssets()
    const card = $(`asset-${target.dataset.asset}`)
    card.classList.add('target')
    card.scrollIntoView({ block: 'center' })
  }
})

window.addEventListener('hashchange', () => { readAddress(); void show() })
if (runs.length) {
  readAddress()
  void show()
} else $('page').innerHTML = '<p class="empty">No run yet. Start one with the static-mesh-check skill.</p>'

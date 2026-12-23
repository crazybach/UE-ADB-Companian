// Differences between the same asset in two builds. No page code here, so the unit tests use it too.
'use strict'
;(() => {
  /** Bounds are compared in cm. Smaller differences come from rounding in the log. */
  const SAME_SIZE = 0.05
  const AXES = ['X', 'Y', 'Z']

  const size = (asset, axis) => (asset.bounds ? asset.bounds.extent[axis] * 2 : null)
  const pivot = (asset, axis) => (asset.bounds ? asset.bounds.origin[axis] : null)
  const shapes = (asset) => asset.collision?.shapeTypes.join(', ') || (asset.collision ? 'None' : null)

  /** Every value of an asset. cost: more is worse. cm: a length. text: only same or different. */
  function values(asset) {
    const list = [{ key: 'lodCount', label: 'LODs', type: 'number', value: asset.lods.length || null }]
    asset.lods.forEach((lod, index) => {
      for (const [name, label] of [['triangles', 'triangles'], ['vertices', 'vertices'], ['sections', 'sections']]) {
        list.push({ key: `lod${index}.${name}`, label: `LOD${index} ${label}`, type: 'cost', value: lod[name] })
      }
    })
    AXES.forEach((axis, index) => list.push({ key: `size${axis}`, label: `Size ${axis}`, type: 'cm', value: size(asset, index) }))
    AXES.forEach((axis, index) => list.push({ key: `centre${axis}`, label: `Centre ${axis}`, type: 'cm', value: pivot(asset, index) }))
    list.push(
      { key: 'collision.shapes', label: 'Collision shapes', type: 'text', value: shapes(asset) },
      { key: 'collision.count', label: 'Shape count', type: 'cost', value: asset.collision?.shapeCount ?? null },
      { key: 'collision.complex', label: 'Complex vertices', type: 'cost', value: asset.collision?.complexVertices ?? null },
      { key: 'collision.mode', label: 'Collision mode', type: 'text', value: asset.collision?.mode ?? null },
      { key: 'collision.enabled', label: 'Collision enabled', type: 'text', value: asset.collision?.enabled ?? null },
    )
    return list
  }

  /** null when the values are equal or one of them is unknown. direction: 1 up, -1 down, 0 different text. */
  function change(type, before, after) {
    if (before == null || after == null) return null
    if (type === 'text') return before === after ? null : { direction: 0, tone: 'other' }
    const difference = after - before
    if (Math.abs(difference) < (type === 'cm' ? SAME_SIZE : 1e-9)) return null
    const direction = Math.sign(difference)
    return { direction, difference, ratio: before ? difference / Math.abs(before) : null, tone: type === 'cost' ? (direction > 0 ? 'up' : 'down') : 'other' }
  }

  /** status: same, changed, added, removed, or skipped when neither run or a failed check gives nothing to compare. */
  function compareAsset(before, after) {
    const [had, has] = [before?.status, after?.status]
    if (had === 'ok' && has === 'ok') {
      const old = new Map(values(before).map((item) => [item.key, item]))
      const now = new Map(values(after).map((item) => [item.key, item]))
      const changes = [...new Set([...now.keys(), ...old.keys()])].flatMap((key) => {
        const { label, type } = now.get(key) ?? old.get(key)
        const [previous, current] = [old.get(key)?.value ?? null, now.get(key)?.value ?? null]
        const found = change(type, previous, current)
        return found ? [{ key, label, type, before: previous, after: current, ...found }] : []
      })
      return { status: changes.length ? 'changed' : 'same', changes }
    }
    if (had === 'missing' && has === 'ok') return { status: 'added', changes: [], reason: 'new in the current build' }
    if (had === 'ok' && has === 'missing') return { status: 'removed', changes: [], reason: 'no longer in the current build' }
    const reason = had === 'missing' && has === 'missing' ? 'not in either build'
      : !before ? 'not checked in the previous run' : !after ? 'not checked in the current run' : 'the check failed in one run'
    return { status: 'skipped', changes: [], reason }
  }

  globalThis.meshCompare = { values, change, compareAsset }
})()

// Builds the Asset Preview mesh list from an Unreal project's Content folder.
// Usage: node scripts/generate-asset-preview-list.mjs <ContentDir> [output.json]
import fs from 'node:fs'
import path from 'node:path'

const [contentDir, outputPath = 'src/data/asset-preview/static-meshes.json'] = process.argv.slice(2)
if (!contentDir || !fs.existsSync(contentDir)) {
  console.error('Usage: node scripts/generate-asset-preview-list.mjs <ContentDir> [output.json]')
  process.exit(1)
}

// These folders are listed under DirectoriesToNeverCook, so they are never in a build.
const NEVER_COOKED = new Set(['Developers', 'Development'])

// Names cannot be trusted (SM_ files include skeletal meshes, physics assets and
// materials), so read the real class from the package header.
function readAssetClass(file, assetName) {
  const fd = fs.openSync(file, 'r')
  try {
    let data = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 4096))
    fs.readSync(fd, data, 0, data.length, 0)
    let offset = 0
    const int = () => { offset += 4; return data.readInt32LE(offset - 4) }
    const skipString = () => { const length = int(); offset += length < 0 ? -2 * length : length }
    int() // tag
    const legacyVersion = int()
    if (legacyVersion !== -4) int()
    int() // UE4 version
    const ue5Version = legacyVersion <= -8 ? int() : 0
    int() // licensee version
    const customVersions = int()
    offset += customVersions * 20
    const headerSize = int()
    skipString()
    const packageFlags = int()
    const nameCount = int()
    const nameOffset = int()
    if (ue5Version >= 1008) offset += 8
    if (packageFlags >= 0) skipString() // localization id, absent when editor-only data is filtered
    offset += 8
    const [exportCount, exportOffset, importCount, importOffset, dependsOffset] = [int(), int(), int(), int(), int()]

    data = Buffer.alloc(headerSize)
    fs.readSync(fd, data, 0, headerSize, 0)
    offset = nameOffset
    const names = []
    for (let i = 0; i < nameCount; i += 1) {
      const length = int()
      const bytes = length < 0 ? -2 * length : length
      names.push(length < 0 ? data.toString('utf16le', offset, offset + bytes - 2) : data.toString('latin1', offset, offset + bytes - 1))
      offset += bytes + 4
    }
    const nameAt = (position) => {
      const number = data.readInt32LE(position + 4)
      return names[data.readInt32LE(position)] + (number ? `_${number - 1}` : '')
    }
    const exportSize = (dependsOffset - exportOffset) / exportCount
    const importSize = (exportOffset - importOffset) / importCount
    for (let i = 0; i < exportCount; i += 1) {
      const position = exportOffset + i * exportSize
      const classIndex = data.readInt32LE(position)
      if (data.readInt32LE(position + 12) !== 0 || nameAt(position + 16) !== assetName || classIndex >= 0) continue
      return nameAt(importOffset + (-classIndex - 1) * importSize + 20)
    }
    return null
  } finally {
    fs.closeSync(fd)
  }
}

const assets = []
const skipped = {}
function walk(dir, parts) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (parts.length === 0 && NEVER_COOKED.has(entry.name)) continue
      walk(path.join(dir, entry.name), [...parts, entry.name])
    } else if (/^SM_[\w-]+\.uasset$/.test(entry.name)) {
      const name = entry.name.slice(0, -'.uasset'.length)
      let assetClass = null
      try { assetClass = readAssetClass(path.join(dir, entry.name), name) } catch { /* reported below */ }
      if (assetClass !== 'StaticMesh') {
        const key = assetClass ?? 'unreadable'
        skipped[key] = [...(skipped[key] ?? []), name]
        continue
      }
      assets.push({
        name,
        group: parts.slice(0, 2).join('/'),
        path: `/Game/${[...parts, name].join('/')}.${name}`,
      })
    }
  }
}
walk(contentDir, [])

const collator = new Intl.Collator('en', { numeric: true })
assets.sort((a, b) => collator.compare(a.group, b.group) || collator.compare(a.name, b.name))

fs.mkdirSync(path.dirname(outputPath), { recursive: true })
fs.writeFileSync(
  outputPath,
  `{\n  "assets": [\n${assets.map((asset) => `    ${JSON.stringify(asset)}`).join(',\n')}\n  ]\n}\n`,
)
console.log(`${assets.length} static meshes written to ${outputPath}`)
for (const [assetClass, names] of Object.entries(skipped)) {
  console.log(`skipped ${names.length} ${assetClass}: ${names.slice(0, 4).join(', ')}`)
}

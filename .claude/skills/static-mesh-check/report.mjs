// Writes the report of a static mesh check: the data of the run, and the site that shows and compares all runs.
//   report.mjs <run folder>     after a run; the check does this by itself
//   report.mjs <site folder>    list the runs again, after run folders were copied in or deleted
//
//   <site>/index.html, web/                      the site, copied from the web folder of this skill
//   <site>/<branch>/<build id>/<yyyyMMddHHmm>/   one run: run.json, assets.jsonl, pictures, summary.csv, data.js
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const skill = path.dirname(fileURLToPath(import.meta.url))
const directory = path.resolve(process.argv[2] || '.')
const folders = (parent) => fs.readdirSync(parent, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)

/** The first line of data.js describes the run, so the list of runs needs only that line. */
function readEntry(folder) {
  const file = path.join(folder, 'data.js')
  if (!fs.existsSync(file)) return null
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8').split('\n', 1)[0].replace(/^\/\/ /, ''))
  } catch {
    return null
  }
}

/** Copies the site and lists every run below it. */
function writeSite(root) {
  const runs = []
  for (const branch of folders(root).filter((name) => name !== 'web')) {
    for (const build of folders(path.join(root, branch))) {
      for (const time of folders(path.join(root, branch, build))) {
        const id = `${branch}/${build}/${time}`
        const entry = readEntry(path.join(root, id))
        if (entry) runs.push({ id, ...entry })
      }
    }
  }
  fs.cpSync(path.join(skill, 'web'), path.join(root, 'web'), { recursive: true, filter: (file) => path.basename(file) !== 'index.html' })
  fs.copyFileSync(path.join(skill, 'web', 'index.html'), path.join(root, 'index.html'))
  fs.writeFileSync(path.join(root, 'web', 'runs.js'), `const meshRuns = ${JSON.stringify(runs, null, 1)}\n`)
  return runs.length
}

if (!fs.existsSync(path.join(directory, 'run.json'))) {
  const total = fs.existsSync(directory) ? writeSite(directory) : 0
  console.log(total ? `${total} runs listed. ${path.join(directory, 'index.html')}` : 'No run.json and no runs in this folder, so no report.')
  process.exit(0)
}

const read = (name, fallback) => (fs.existsSync(path.join(directory, name)) ? fs.readFileSync(path.join(directory, name), 'utf-8') : fallback)
const run = JSON.parse(read('run.json'))
const progress = JSON.parse(read('progress.json', '{}'))
const assets = read('assets.jsonl', '').split('\n').flatMap((line) => {
  try {
    return [JSON.parse(line)]
  } catch {
    return [] // The last line of an interrupted run can be cut off.
  }
})

const having = (status) => assets.filter((asset) => asset.status === status)
const problems = []
if (progress.message) problems.push(progress.message)
if (assets.length < run.assets.length) problems.push(`${assets.length} of ${run.assets.length} assets are done.`)
for (const asset of having('failed').slice(0, 10)) problems.push(`${asset.name}: ${asset.note}`)
if (having('failed').length > 10) problems.push(`${having('failed').length - 10} more assets failed.`)
for (const asset of having('ok').filter((item) => item.note).slice(0, 10)) problems.push(`${asset.name}: ${asset.note}`)
const passed = assets.length === run.assets.length && !having('failed').length

// One row per LOD, for spreadsheets.
const cm = (value) => (value == null ? '' : Number(value.toFixed(2)))
const quote = (value) => (/[",]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : value ?? '')
const rows = assets.flatMap((asset) => (asset.lods.length ? asset.lods : [{}]).map((lod, index) => [
  asset.name, asset.path, asset.status, asset.lods.length || '', asset.lods.length ? index : '', lod.triangles, lod.vertices, lod.sections,
  ...[0, 1, 2].map((axis) => cm(asset.bounds && asset.bounds.extent[axis] * 2)), ...[0, 1, 2].map((axis) => cm(asset.bounds?.origin[axis])),
  asset.collision?.shapeTypes.join('+'), asset.collision?.shapeCount, asset.collision?.complexVertices, asset.collision?.mode, asset.collision?.enabled,
  asset.images[`LOD${index}`],
].map(quote).join(',')))
fs.writeFileSync(path.join(directory, 'summary.csv'), [
  'asset,path,status,lods,lod,triangles,vertices,sections,sizeX,sizeY,sizeZ,centreX,centreY,centreZ,collisionShapes,shapeCount,complexVertices,collisionMode,collisionEnabled,image',
  ...rows, '',
].join('\r\n'))

const entry = { branch: run.build.branch, buildId: run.build.buildId, createdAt: run.createdAt, assets: assets.length, passed }
fs.writeFileSync(path.join(directory, 'data.js'), `// ${JSON.stringify(entry)}\nwindow.meshData = ${JSON.stringify({
  device: run.device.model,
  engine: `${run.build.engineVersion} ${run.build.configuration}`,
  selection: run.selection,
  view: run.view,
  planned: run.assets.length,
  minutes: Math.round(assets.reduce((sum, asset) => sum + asset.seconds, 0) / 6) / 10,
  problems,
  assets,
})}\n`)

const root = path.resolve(directory, '..', '..', '..')
writeSite(root)
const link = `../../../index.html#${encodeURI(path.relative(root, directory).replace(/\\/g, '/'))}`
fs.writeFileSync(path.join(directory, 'report.html'), `<!DOCTYPE html><meta charset="utf-8"><title>Static mesh check</title><meta http-equiv="refresh" content="0; url=${link}"><a href="${link}">Open the report of this run</a>\n`)
console.log(`${passed ? 'Complete' : 'Incomplete'}: ${having('ok').length} assets checked, ${having('missing').length} not in this build, ${having('failed').length} failed. Report: ${path.join(directory, 'report.html')}`)

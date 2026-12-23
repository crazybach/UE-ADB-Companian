import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import '../.claude/skills/static-mesh-check/web/compare.js'
import { folderNames, parseBuild, selectAssets } from '../src/services/mesh-check.ts'

const { compareAsset } = globalThis.meshCompare
const asset = (name, group = 'Props') => ({ name, group, path: `/Game/${group}/${name}.${name}` })
const checked = (changes = {}) => ({
  ...asset('SM_Crate'), status: 'ok', images: {}, seconds: 9,
  lods: [{ triangles: 1000, vertices: 600, sections: 2 }, { triangles: 400, vertices: 250, sections: 1 }],
  bounds: { origin: [0, 0, 50], extent: [50, 50, 50] },
  collision: { kind: 'shapes', shapeTypes: ['Box'], mode: 'Project default', enabled: 'Query and physics', shapeCount: 1, complexVertices: 600 },
  ...changes,
})

test('the same list always gives the same evenly spread assets', () => {
  const list = Array.from({ length: 100 }, (_, index) => asset(`SM_${index}`, index < 50 ? 'Trees' : 'Props'))
  assert.deepEqual(selectAssets(list, { max: 4 }).map(({ name }) => name), ['SM_0', 'SM_25', 'SM_50', 'SM_75'])
  assert.equal(selectAssets(list, { max: 0 }).length, 100)
  assert.equal(selectAssets(list, { max: 0, filter: 'trees sm_1' }).length, 11)
  assert.deepEqual(selectAssets(list, { max: 1, names: ['sm_7', list[3].path] }).map(({ name }) => name), ['SM_7', 'SM_3'])
  assert.throws(() => selectAssets(list, { max: 1, names: ['SM_Nope'] }), /sm_nope/)
  assert.deepEqual(folderNames([asset('A', 'X'), asset('A', 'Y'), asset('B')]), ['A', 'A_2', 'B'])
})

test('the build is read from the log, or from the install time', () => {
  const log = 'LogInit: Branch Name: ++game+dev_branch\nLogInit: Build Configuration: Development\nurl?a=1&ver=2026010100&x'
  const build = parseBuild(log, '2026-12-22 11:02:29')
  assert.deepEqual([build.branch, build.buildId, build.configuration], ['dev_branch', '2026010100', 'Development'])
  assert.equal(parseBuild('', '2026-12-22 11:02:29').buildId, 'installed_20261222110229')
})

test('changes of LODs, bounds and collision have a direction', () => {
  assert.deepEqual(compareAsset(checked(), checked()), { status: 'same', changes: [] })
  const after = checked({
    lods: [{ triangles: 1200, vertices: 540, sections: 2 }],
    bounds: { origin: [0, 0, 50.01], extent: [50, 50, 60] },
    collision: { ...checked().collision, shapeTypes: ['Convex'], shapeCount: 3 },
  })
  const { status, changes } = compareAsset(checked(), after)
  assert.equal(status, 'changed')
  assert.deepEqual(changes.map(({ key, tone, difference }) => [key, tone, difference]), [
    ['lodCount', 'other', -1],
    ['lod0.triangles', 'up', 200],
    ['lod0.vertices', 'down', -60],
    ['sizeZ', 'other', 20],
    ['collision.shapes', 'other', undefined],
    ['collision.count', 'up', 2],
  ])
  assert.equal(changes[1].ratio, 0.2)
})

test('assets that only one build has are new or removed', () => {
  const missing = { ...checked(), status: 'missing', lods: [], bounds: null, collision: null }
  assert.equal(compareAsset(missing, checked()).status, 'added')
  assert.equal(compareAsset(checked(), missing).status, 'removed')
  assert.equal(compareAsset(missing, missing).status, 'skipped')
  assert.equal(compareAsset(null, checked()).status, 'skipped')
})

test('the report lists every run and marks an unfinished one', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-check-'))
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.claude/skills/static-mesh-check/report.mjs')
  try {
    const write = (build, results) => {
      const directory = path.join(root, 'dev', build, '202612230900')
      fs.mkdirSync(directory, { recursive: true })
      fs.writeFileSync(path.join(directory, 'run.json'), JSON.stringify({
        createdAt: '2026-12-23T01:00:00.000Z', build: { branch: 'dev', buildId: build, engineVersion: '5.4', configuration: 'Development' },
        device: { model: 'Tab' }, view: { degrees: 20, yaw: 45 }, selection: 'all', assets: [asset('SM_Crate')],
      }))
      // The cut line is what a killed run leaves behind.
      fs.writeFileSync(path.join(directory, 'assets.jsonl'), `${results.map((item) => `${JSON.stringify(item)}\n`).join('')}{"path":`)
      execFileSync(process.execPath, [script, directory])
      return directory
    }
    const first = write('100', [checked()])
    write('101', [])
    const runs = JSON.parse(fs.readFileSync(path.join(root, 'web', 'runs.js'), 'utf8').replace('const meshRuns = ', ''))
    assert.deepEqual(runs.map(({ id, passed }) => [id, passed]), [['dev/100/202612230900', true], ['dev/101/202612230900', false]])
    assert.ok(fs.existsSync(path.join(root, 'index.html')))
    const rows = fs.readFileSync(path.join(first, 'summary.csv'), 'utf8').trim().split('\r\n')
    assert.equal(rows.length, 3)
    assert.match(rows[1], /^SM_Crate,.*,ok,2,0,1000,600,2,100,100,100,0,0,50,Box,1,600,/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addTriangleCounts,
  buildCameraCommand,
  buildFitCommand,
  parseBounds,
  parseCollision,
  parseGetAll,
  parseMeshList,
  parsePreviewAssets,
} from '../src/services/asset-preview.ts'

// Log lines captured from a Development build on a Galaxy Tab.
const TREE = '/Game/Trees/SM_Tree.SM_Tree'
const HEADER = '[2026.12.23-07.57.14:771][198],NumKB,MaxKB,ResKBExc,ResKBInc,ResKBResi,DistFieldKB,LODCount,ResiLODCount,VertsLOD0,VertsLOD1,VertsLOD2,Verts Total,Verts Coll,Coll Shapes,NumComps,NumInst,Nanite,CPUAccessOverheadKB,UnknownRef,Streaming,Name'
const ROW = `[2026.12.23-07.57.14:771][198],           3,           4,         487,        1080,         487,           0,           3,           3,        4713,        2595,        1654,        8962,        4478,           2,           1,           1,          No,                 484,          No,          No, StaticMesh ${TREE}`
const triangles = (lod, section, count, shadow, instances = 1, mesh = TREE) =>
  `[x][850]LogStaticMesh: Display: lod:${lod}/3   sel:0   section:${section}/2   runs:   1   inst:       ${instances}   tris:     ${count}   cast shadow:1   cull:199614848   shadow:${shadow}     ${mesh} M_Env_Plant`

test('mesh list gives the LOD, vertex and collision counts', () => {
  const row = parseMeshList([HEADER, ROW], TREE)
  assert.deepEqual(row?.lods.map((lod) => lod.vertices), [4713, 2595, 1654])
  assert.equal(row.shapeCount, 2)
  assert.equal(row.complexVertices, 4478)
  assert.equal(parseMeshList([HEADER, ROW], '/Game/Trees/SM_Other.SM_Other'), null)
})

test('triangles add up per section, ignoring repeated passes and other meshes', () => {
  const lods = addTriangleCounts(parseMeshList([HEADER, ROW], TREE).lods, [
    triangles(0, 0, 904, 0), triangles(0, 1, 3927, 0), triangles(0, 0, 904, 1), triangles(0, 1, 3927, 1),
    triangles(1, 0, 5850, 0, 10), triangles(1, 0, 99, 0, 1, '/Game/Trees/SM_Other.SM_Other'),
  ], TREE)
  assert.deepEqual(lods.map((lod) => lod.triangles), [4831, 585, null])
  assert.deepEqual(lods.map((lod) => lod.sections), [2, 1, null])
})

test('bounds are read from a getall reply', () => {
  const line = `[x][195]0) StaticMesh ${TREE}.ExtendedBounds = (Origin=(X=-64.085213,Y=-8.212822,Z=353.469208),BoxExtent=(X=281.541878,Y=279.656898,Z=354.894501),SphereRadius=372.074211)`
  const [row] = parseGetAll([line], 'ExtendedBounds')
  assert.equal(row.object, TREE)
  assert.deepEqual(parseBounds(row.value)?.extent, [281.541878, 279.656898, 354.894501])
})

test('collision kind is recognised even when the log line is cut short', () => {
  const cut = '(SphereElems=,BoxElems=,SphylElems=,ConvexElems=((VertexData=((X=-216.2,Y=-19'
  const instance = '(ObjectType=ECC_WorldStatic,CollisionEnabled=NoCollision,SleepFamily=Normal'
  const shapes = parseCollision(cut, 'CTF_UseDefault', instance)
  assert.deepEqual([shapes.kind, shapes.shapeTypes, shapes.enabled], ['shapes', ['Convex'], 'No collision'])
  assert.equal(parseCollision(cut, 'CTF_UseComplexAsSimple', instance).kind, 'triangles')
  assert.equal(parseCollision('(SphereElems=,BoxElems=,SphylElems=,ConvexElems=)', 'CTF_UseDefault', '').kind, 'none')
  assert.deepEqual(parseCollision('(SphereElems=,BoxElems=((Center=(X=1', 'CTF_UseDefault', '').shapeTypes, ['Box', '...'])
})

test('the camera keeps its distance from the preview location at every angle', () => {
  const settings = { location: { x: 100, y: 0, z: 400 }, cameraYaw: 0 }
  for (const degrees of [0, 15, 45, 90]) {
    const [, x, y, z, pitch] = buildCameraCommand(settings, 10, degrees).split(' ').map(Number)
    assert.equal(pitch + degrees, 0)
    assert.ok(Math.abs(Math.hypot(x - 100, y, z - 400) - 1000) < 0.01)
  }
})

test('asset paths that could break out of the device shell are dropped', () => {
  const assets = [{ path: TREE }, { path: "/Game/A.A'; reboot; '" }, { path: TREE }]
  assert.deepEqual(parsePreviewAssets({ assets }).map((asset) => asset.name), ['SM_Tree'])
})

test('the fitted camera shows every corner of the bounds with equal margins', () => {
  const settings = { location: { x: 100, y: 0, z: 400 } }
  const halfHeight = Math.tan(Math.PI / 6) / (16 / 9)
  for (const extent of [[300, 300, 300], [5, 5, 900], [2000, 20, 20], [0.5, 0.5, 0.5], [30, 4000, 10]]) {
    for (const aspect of [1.6, 2.2]) {
      const bounds = { origin: [-3000, 50, 700], extent }
      const [x, y, z] = buildFitCommand(settings, bounds, { degrees: 20, yaw: 45, aspect }).split(' ').slice(1).map(Number)
      const [pitch, yaw] = [-20, 45].map((degrees) => degrees * Math.PI / 180)
      const forward = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)]
      const right = [-Math.sin(yaw), Math.cos(yaw), 0]
      const up = [-Math.sin(pitch) * Math.cos(yaw), -Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch)]
      const corners = Array.from({ length: 8 }, (_, corner) => {
        const local = extent.map((size, axis) => (corner >> axis & 1 ? size : -size))
        const view = [100 - 3000 + local[0] - x, 50 + local[1] - y, 400 + 700 + local[2] - z]
        const along = (axis) => view.reduce((sum, value, index) => sum + value * axis[index], 0)
        return [along(right) / along(forward) / (halfHeight * aspect), along(up) / along(forward) / halfHeight]
      })
      const edges = [0, 1].map((axis) => corners.map((corner) => corner[axis])).map((values) => [Math.min(...values), Math.max(...values)])
      for (const [low, high] of edges) {
        assert.ok(low > -0.885 && high < 0.885, `${extent} leaves the screen: ${low} ${high}`)
        assert.ok(Math.abs(low + high) < 0.02, `${extent} is not centred: ${low} ${high}`)
      }
      // Tiny meshes stay small because the camera keeps a minimum distance.
      if (extent[0] > 1) assert.ok(edges.some(([low, high]) => high - low > 1.75), `${extent} does not fill the screen`)
    }
  }
})

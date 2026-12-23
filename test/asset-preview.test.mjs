import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addTriangleCounts,
  buildCameraCommand,
  parseBounds,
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

test('mesh list gives the LOD and vertex counts', () => {
  assert.deepEqual(parseMeshList([HEADER, ROW], TREE)?.map((lod) => lod.vertices), [4713, 2595, 1654])
  assert.equal(parseMeshList([HEADER, ROW], '/Game/Trees/SM_Other.SM_Other'), null)
})

test('triangles add up per section, ignoring repeated passes and other meshes', () => {
  const lods = addTriangleCounts(parseMeshList([HEADER, ROW], TREE), [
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

test('the camera keeps its distance at every angle', () => {
  const settings = { location: { x: 100, y: 0, z: 400 }, cameraYaw: 0 }
  for (const degrees of [15, 30, 45]) {
    const [, x, y, z, pitch] = buildCameraCommand(settings, 1, 10, degrees).split(' ').map(Number)
    assert.equal(pitch, -degrees)
    assert.ok(Math.abs(Math.hypot(x - 100, y, z - 500) - 1000) < 0.01)
  }
})

test('asset paths that could break out of the device shell are dropped', () => {
  const assets = [{ path: TREE }, { path: "/Game/A.A'; reboot; '" }, { path: TREE }]
  assert.deepEqual(parsePreviewAssets({ assets }).map((asset) => asset.name), ['SM_Tree'])
})

import type { AssetPreviewSettings, MeshBounds, MeshCollision, MeshLod, PreviewAsset } from '../types/asset-preview'

const CM_PER_METER = 100

// Commands are wrapped in single quotes for the device shell, so anything read
// from the editable JSON files has to be limited to characters that are safe there.
const ASSET_PATH = /^\/[\w-]+(?:\/[\w-]+)+\.[\w-]+$/
const SAFE_COMMAND = /^[\w ./:=(),+-]+$/

export function isValidAssetPath(value: string): boolean {
  return ASSET_PATH.test(value)
}

function asNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`settings.json: "${field}" must be a number.`)
  }
  return value
}

export function parsePreviewSettings(raw: unknown): AssetPreviewSettings {
  const source = (raw ?? {}) as Record<string, unknown>
  const location = (source.location ?? {}) as Record<string, unknown>
  const sceneCommand = String(source.sceneCommand ?? '').trim()
  const sceneMap = String(source.sceneMap ?? '').trim()
  if (!SAFE_COMMAND.test(sceneCommand)) throw new Error('settings.json: "sceneCommand" is missing or has unsupported characters.')
  if (!/^\/[\w/-]+$/.test(sceneMap)) throw new Error('settings.json: "sceneMap" must be a map path such as /Game/Maps/Name.')
  return {
    sceneCommand,
    sceneMap,
    location: {
      x: asNumber(location.x, 'location.x'),
      y: asNumber(location.y, 'location.y'),
      z: asNumber(location.z, 'location.z'),
    },
    cameraYaw: asNumber(source.cameraYaw, 'cameraYaw'),
    zStepMeters: asNumber(source.zStepMeters, 'zStepMeters'),
    rotateStepDegrees: asNumber(source.rotateStepDegrees, 'rotateStepDegrees'),
    spinDegreesPerSecond: asNumber(source.spinDegreesPerSecond, 'spinDegreesPerSecond'),
  }
}

export function parsePreviewAssets(raw: unknown): PreviewAsset[] {
  const entries = (raw as { assets?: unknown } | null)?.assets
  if (!Array.isArray(entries)) throw new Error('static-meshes.json: expected an "assets" list.')
  const seen = new Set<string>()
  const assets: PreviewAsset[] = []
  for (const entry of entries) {
    const candidate = (entry ?? {}) as Record<string, unknown>
    const path = String(candidate.path ?? '').trim()
    if (!isValidAssetPath(path) || seen.has(path)) continue
    seen.add(path)
    assets.push({
      path,
      name: String(candidate.name ?? '').trim() || path.slice(path.lastIndexOf('.') + 1),
      group: String(candidate.group ?? '').trim() || 'Other',
    })
  }
  return assets
}

const num = (value: number) => String(Number(value.toFixed(3)))

export function buildLocationCommand(actor: string, settings: AssetPreviewSettings, zOffsetMeters: number): string {
  const { x, y, z } = settings.location
  return `ke ${actor} K2_SetActorLocation (X=${num(x)},Y=${num(y)},Z=${num(z + zOffsetMeters * CM_PER_METER)}) false () true`
}

export function buildRotateCommand(actor: string, degrees: number): string {
  return `ke ${actor} K2_AddActorWorldRotation (Pitch=0,Yaw=${num(degrees)},Roll=0) false () true`
}

/**
 * Places the camera at a distance from the preview location, looking down at it by the given angle.
 * The location stays the target when the asset is raised or lowered.
 */
export function buildCameraCommand(
  settings: AssetPreviewSettings,
  meters: number,
  degrees: number,
): string {
  const pitch = -degrees * Math.PI / 180
  const yaw = settings.cameraYaw * Math.PI / 180
  const distance = meters * CM_PER_METER
  const x = settings.location.x - Math.cos(pitch) * Math.cos(yaw) * distance
  const y = settings.location.y - Math.cos(pitch) * Math.sin(yaw) * distance
  const z = settings.location.z - Math.sin(pitch) * distance
  return `debugcamsettransform ${[x, y, z, -degrees, settings.cameraYaw, 0].map(num).join(' ')}`
}

/** In degrees, for a 16:9 screen. The debug camera otherwise takes over whatever the game camera had. */
export const FIT_FIELD_OF_VIEW = 60
/** The game keeps the height of the view on every screen, so other screen shapes see more or less at the sides. */
const HALF_HEIGHT = Math.tan(FIT_FIELD_OF_VIEW / 2 * Math.PI / 180) / (16 / 9)
/** How much of the screen the mesh may fill. The rest keeps it clear of the edges. */
const FIT_FILL = 0.88
const MIN_CAMERA_DISTANCE = 15

/** Places the camera so that the bounds of the mesh just fit the screen, with equal margins. */
export function buildFitCommand(
  settings: AssetPreviewSettings,
  bounds: MeshBounds,
  view: { degrees: number; yaw: number; aspect: number },
  zOffsetMeters = 0,
): string {
  const pitch = -view.degrees * Math.PI / 180
  const yaw = view.yaw * Math.PI / 180
  const forward = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)]
  const right = [-Math.sin(yaw), Math.cos(yaw), 0]
  const up = [-Math.sin(pitch) * Math.cos(yaw), -Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch)]
  const corners = Array.from({ length: 8 }, (_, corner) => bounds.extent.map((size, axis) => (corner >> axis & 1 ? size : -size)))
  const along = (corner: number[], axis: number[]) => corner.reduce((sum, value, index) => sum + value * axis[index], 0)

  /** The nearest distance at which all corners fit, and the sideways move that gives both edges the same margin. */
  const fit = (axis: number[], slope: number) => {
    const high = Math.max(...corners.map((corner) => along(corner, axis) - slope * along(corner, forward)))
    const low = Math.min(...corners.map((corner) => along(corner, axis) + slope * along(corner, forward)))
    return { distance: (high - low) / (2 * slope), shift: (high + low) / 2 }
  }
  /** The same margins for a camera that has to stay further away because of the other direction. */
  const centre = (axis: number[], slope: number, distance: number) => {
    let [narrow, wide] = [0, slope]
    for (let step = 0; step < 40; step += 1) {
      const middle = (narrow + wide) / 2
      if (fit(axis, middle).distance > distance) narrow = middle
      else wide = middle
    }
    return fit(axis, wide).shift
  }
  const slopeUp = HALF_HEIGHT * FIT_FILL
  const slopeAcross = slopeUp * view.aspect
  const nearest = Math.min(...corners.map((corner) => along(corner, forward)))
  const distance = Math.max(fit(right, slopeAcross).distance, fit(up, slopeUp).distance, MIN_CAMERA_DISTANCE - nearest)
  const shiftAcross = centre(right, slopeAcross, distance)
  const shiftUp = centre(up, slopeUp, distance)
  const { x, y, z } = settings.location
  const target = [x + bounds.origin[0], y + bounds.origin[1], z + zOffsetMeters * CM_PER_METER + bounds.origin[2]]
  const position = target.map((value, axis) => (
    value - forward[axis] * distance + right[axis] * shiftAcross + up[axis] * shiftUp))
  return `debugcamsettransform ${[...position, -view.degrees, view.yaw, 0].map(num).join(' ')}`
}

/** Reads `N) Class /Path/To.Object.Property = Value` rows printed by the engine's getall command. */
export function parseGetAll(lines: string[], property: string): { object: string; value: string }[] {
  const row = new RegExp(`\\d+\\) \\S+ (\\S+)\\.${property} = ?(.*)$`)
  return lines.flatMap((line) => {
    const match = line.match(row)
    return match ? [{ object: match[1], value: match[2].trim() }] : []
  })
}

const vector = ([x, y, z]: MeshBounds['origin']) => `(X=${num(x)},Y=${num(y)},Z=${num(z)})`

/** Fits a box component, attached to the preview actor, around the mesh. */
export function buildBoundsCommands(box: string, bounds: MeshBounds): string[] {
  return [
    `ke ${box} K2_SetRelativeLocation ${vector(bounds.origin)} false () true`,
    `ke ${box} SetBoxExtent ${vector(bounds.extent)} false`,
    // The thickness is in world units, so it has to follow the size of the mesh to look the same.
    `ke ${box} SetLineThickness ${num(Math.max(...bounds.extent) * 0.01)}`,
  ]
}

/** Reads the FBoxSphereBounds text of a mesh's ExtendedBounds property. */
export function parseBounds(value: string): MeshBounds | null {
  const read = (name: string): MeshBounds['origin'] | null => {
    const match = value.match(new RegExp(`${name}=\\(X=([-\\d.]+),Y=([-\\d.]+),Z=([-\\d.]+)\\)`))
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
  }
  const origin = read('Origin')
  const extent = read('BoxExtent')
  return origin && extent ? { origin, extent } : null
}

const SHAPE_TYPES: Record<string, string> = { Sphyl: 'Capsule', TaperedCapsule: 'Tapered capsule', LevelSet: 'Level set' }

const COLLISION_MODES: Record<string, string> = {
  CTF_UseDefault: 'Project default',
  CTF_UseSimpleAndComplex: 'Simple and complex',
  CTF_UseSimpleAsComplex: 'Simple as complex',
  CTF_UseComplexAsSimple: 'Complex as simple',
}

const COLLISION_ENABLED: Record<string, string> = {
  NoCollision: 'No collision',
  QueryOnly: 'Query only',
  PhysicsOnly: 'Physics only',
  QueryAndPhysics: 'Query and physics',
}

/** Reads collision details from the AggGeom, CollisionTraceFlag and DefaultInstance of a mesh's BodySetup. */
export function parseCollision(aggGeom: string, traceFlag: string, defaultInstance: string): MeshCollision {
  const shapeTypes = [...aggGeom.matchAll(/(\w+)Elems=\(/g)].map(([, type]) => SHAPE_TYPES[type] ?? type)
  // Android cuts long log lines, so types listed after a long one can be missing.
  if (shapeTypes.length && !/[(,]ConvexElems=/.test(aggGeom)) shapeTypes.push('...')
  const enabled = defaultInstance.match(/CollisionEnabled=(\w+)/)?.[1] ?? ''
  const kind = traceFlag === 'CTF_UseComplexAsSimple' ? 'triangles' : shapeTypes.length ? 'shapes' : 'none'
  return {
    kind,
    shapeTypes,
    mode: COLLISION_MODES[traceFlag] ?? '-',
    enabled: COLLISION_ENABLED[enabled] ?? '-',
    shapeCount: null,
    complexVertices: null,
  }
}

export interface MeshListRow {
  lods: MeshLod[]
  shapeCount: number
  complexVertices: number
}

/** Reads LOD, vertex and collision counts from the output of `ListStaticMeshes -csv`. */
export function parseMeshList(lines: string[], meshPath: string): MeshListRow | null {
  const header = lines.find((line) => line.includes(',LODCount,') && line.includes(',VertsLOD0,'))
  const row = lines.find((line) => line.trimEnd().endsWith(` ${meshPath}`) && line.includes(', StaticMesh '))
  if (!header || !row) return null
  const names = header.split(',').map((name) => name.trim())
  const cells = row.split(',').map((cell) => cell.trim())
  const read = (name: string) => Number(cells[names.indexOf(name)])
  const count = read('LODCount')
  if (!Number.isInteger(count) || count < 1) return null

  // The engine lists the first three LODs and a total, which also gives a fourth.
  const vertices = [0, 1, 2].map((index) => read(`VertsLOD${index}`))
  if (count === 4) vertices.push(read('Verts Total') - vertices[0] - vertices[1] - vertices[2])
  const lods = Array.from({ length: count }, (_, index) => ({
    triangles: null,
    vertices: vertices[index] ?? null,
    sections: null,
  }))
  return { lods, shapeCount: read('Coll Shapes'), complexVertices: read('Verts Coll') }
}

/** Adds the triangle counts printed by `foliage.LogFoliageFrame`, one row per LOD section and pass. */
export function addTriangleCounts(lods: MeshLod[], lines: string[], meshPath: string): MeshLod[] {
  const sections = lods.map(() => new Map<number, number>())
  for (const line of lines) {
    const match = line.match(/lod:(\d+)\/\d+ .*section:(\d+)\/\d+ .*inst:\s*(\d+)\s+tris:\s*(\d+) /)
    if (!match || !line.includes(` ${meshPath} `)) continue
    const [lod, section, instances, triangles] = match.slice(1).map(Number)
    if (instances > 0) sections[lod]?.set(section, triangles / instances)
  }
  return lods.map((lod, index) => (sections[index].size ? {
    ...lod,
    triangles: [...sections[index].values()].reduce((total, value) => total + value, 0),
    sections: sections[index].size,
  } : lod))
}

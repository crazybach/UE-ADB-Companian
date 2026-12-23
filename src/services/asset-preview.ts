import type { AssetPreviewSettings, CameraPreset, MeshBounds, MeshLod, PreviewAsset } from '../types/asset-preview'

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
  if (!Array.isArray(source.cameraPresets) || !source.cameraPresets.length) {
    throw new Error('settings.json: "cameraPresets" needs at least one entry.')
  }
  const cameraPresets = source.cameraPresets.map((entry): CameraPreset => {
    const preset = (entry ?? {}) as Record<string, unknown>
    return { label: String(preset.label ?? ''), meters: asNumber(preset.meters, 'cameraPresets.meters') }
  })
  const cameraAngles = (Array.isArray(source.cameraAngles) ? source.cameraAngles : [15, 30, 45])
    .map((angle) => asNumber(angle, 'cameraAngles'))
  return {
    sceneCommand,
    sceneMap,
    location: {
      x: asNumber(location.x, 'location.x'),
      y: asNumber(location.y, 'location.y'),
      z: asNumber(location.z, 'location.z'),
    },
    cameraAngles,
    cameraYaw: asNumber(source.cameraYaw, 'cameraYaw'),
    cameraPresets,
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

/** Places the camera at a distance from the asset, looking down at it by the given angle. */
export function buildCameraCommand(
  settings: AssetPreviewSettings,
  zOffsetMeters: number,
  meters: number,
  degrees: number,
): string {
  const pitch = -degrees * Math.PI / 180
  const yaw = settings.cameraYaw * Math.PI / 180
  const distance = meters * CM_PER_METER
  const x = settings.location.x - Math.cos(pitch) * Math.cos(yaw) * distance
  const y = settings.location.y - Math.cos(pitch) * Math.sin(yaw) * distance
  const z = settings.location.z + zOffsetMeters * CM_PER_METER - Math.sin(pitch) * distance
  return `debugcamsettransform ${[x, y, z, -degrees, settings.cameraYaw, 0].map(num).join(' ')}`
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

/** Reads LOD and vertex counts from the output of `ListStaticMeshes -csv`. */
export function parseMeshList(lines: string[], meshPath: string): MeshLod[] | null {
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
  return Array.from({ length: count }, (_, index) => ({
    triangles: null,
    vertices: vertices[index] ?? null,
    sections: null,
  }))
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

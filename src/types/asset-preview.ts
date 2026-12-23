export interface PreviewAsset {
  name: string
  group: string
  path: string
}

export interface AssetPreviewSettings {
  sceneCommand: string
  sceneMap: string
  /** World position in Unreal units (cm) where the preview actor is placed. */
  location: { x: number; y: number; z: number }
  cameraYaw: number
  zStepMeters: number
  rotateStepDegrees: number
  spinDegreesPerSecond: number
}

export interface MeshLod {
  triangles: number | null
  vertices: number | null
  sections: number | null
}

export interface MeshBounds {
  origin: [number, number, number]
  extent: [number, number, number]
}

/** Packaged builds can draw simple shapes, but not collision that uses the mesh triangles. */
export type CollisionKind = 'shapes' | 'triangles' | 'none'

export interface MeshCollision {
  kind: CollisionKind
  /** Simple shape types in use, such as Box or Convex. */
  shapeTypes: string[]
  /** Which collision the engine uses for simple and complex queries. */
  mode: string
  /** The asset's own setting. An actor in a level can override it. */
  enabled: string
  shapeCount: number | null
  complexVertices: number | null
}

export interface AssetPreviewState {
  meshPath: string | null
  /** Null until the mesh details have been read from the game. */
  lods: MeshLod[] | null
  /** Null when the engine picks the LOD by distance. */
  forcedLod: number | null
  bounds: MeshBounds | null
  boundsVisible: boolean
  /** Null until known. */
  collision: MeshCollision | null
  /** The engine draws collision for the whole level, not one mesh. */
  collisionVisible: boolean
  castShadow: boolean
  debugInfoVisible: boolean
  zOffsetMeters: number
  spinning: boolean
}

export interface AssetPreviewConfigResult {
  success: boolean
  settings?: AssetPreviewSettings
  assets: PreviewAsset[]
  state: AssetPreviewState
  error?: string
}

export type AssetPreviewAction =
  | { type: 'open-scene' }
  | { type: 'show-mesh'; path: string }
  | { type: 'mesh-info' }
  | { type: 'lod'; index: number | null }
  | { type: 'bounds'; visible: boolean }
  | { type: 'collision'; visible: boolean }
  | { type: 'shadow'; enabled: boolean }
  | { type: 'debug-info'; visible: boolean }
  | { type: 'camera'; meters: number; degrees: number }
  /** Frames the whole mesh, whatever its size. `aspect` is screen width divided by height. */
  | { type: 'fit-camera'; degrees: number; yaw: number; aspect: number }
  /** Hides the level, the players and the HUD, so only the preview asset is left. Reopen the scene to undo. */
  | { type: 'isolate' }
  | { type: 'exit-camera' }
  | { type: 'move-z'; meters: number }
  | { type: 'rotate'; degrees: number }
  | { type: 'spin'; enabled: boolean }
  | { type: 'remove' }

export interface AssetPreviewActionResult {
  success: boolean
  message: string
  state: AssetPreviewState
}

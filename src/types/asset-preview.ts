export interface PreviewAsset {
  name: string
  group: string
  path: string
}

export interface CameraPreset {
  label: string
  meters: number
}

export interface AssetPreviewSettings {
  sceneCommand: string
  sceneMap: string
  /** World position in Unreal units (cm) where the preview actor is placed. */
  location: { x: number; y: number; z: number }
  /** Degrees looking down at the asset. */
  cameraAngles: number[]
  cameraYaw: number
  cameraPresets: CameraPreset[]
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

export interface AssetPreviewState {
  meshPath: string | null
  /** Null until the mesh details have been read from the game. */
  lods: MeshLod[] | null
  /** Null when the engine picks the LOD by distance. */
  forcedLod: number | null
  bounds: MeshBounds | null
  boundsVisible: boolean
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
  | { type: 'camera'; meters: number; degrees: number }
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

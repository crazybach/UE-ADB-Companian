import type { MeshBounds, MeshCollision, MeshLod, PreviewAsset } from './asset-preview'

export interface MeshCheckBuild {
  branch: string
  buildId: string
  configuration: string
  engineVersion: string
  compiled: string
  installedAt: string
}

/** run.json: everything needed to continue a run or to repeat it on another build. */
export interface MeshCheckRun {
  format: 1
  createdAt: string
  build: MeshCheckBuild
  device: { model: string; android: string }
  view: { degrees: number; yaw: number }
  selection: string
  assets: PreviewAsset[]
}

/** One line of assets.jsonl. */
export interface MeshCheckResult extends PreviewAsset {
  /** missing = the asset is not in the installed build. */
  status: 'ok' | 'missing' | 'failed'
  note?: string
  lods: MeshLod[]
  bounds: MeshBounds | null
  collision: MeshCollision | null
  /** Pictures by view: LOD0, LOD1, ... and Collision. Paths are relative to the run folder. */
  images: Record<string, string>
  seconds: number
}

/** progress.json, updated after every asset. */
export interface MeshCheckProgress {
  state: 'running' | 'finished' | 'stopped' | 'failed'
  pid: number
  serial: string
  done: number
  total: number
  current?: string
  message?: string
  updatedAt: string
}

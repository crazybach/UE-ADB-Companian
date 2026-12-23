import type { PreviewAsset } from '../types/asset-preview'

export interface MeshSelection {
  /** 0 = every asset. */
  max: number
  /** Words that must all appear in the asset path. */
  filter?: string
  /** Exact asset names or paths. */
  names?: string[]
}

/** Always picks the same assets from the same list, spread evenly, so that two builds can be compared. */
export function selectAssets(assets: PreviewAsset[], { max, filter = '', names = [] }: MeshSelection): PreviewAsset[] {
  if (names.length) {
    const wanted = names.map((name) => name.trim().toLowerCase()).filter(Boolean)
    const found = wanted.map((name) => assets.find((asset) => [asset.name, asset.path].some((value) => value.toLowerCase() === name)))
    const unknown = wanted.filter((_, index) => !found[index])
    if (unknown.length) throw new Error(`Not in the asset list: ${unknown.join(', ')}.`)
    return [...new Set(found as PreviewAsset[])]
  }
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = assets.filter((asset) => words.every((word) => asset.path.toLowerCase().includes(word)))
  if (max < 1 || matches.length <= max) return matches
  return Array.from({ length: max }, (_, index) => matches[Math.floor((index * matches.length) / max)])
}

/** A folder name for every asset. Assets with the same name in different folders stay apart. */
export function folderNames(assets: PreviewAsset[]): string[] {
  const used = new Set<string>()
  return assets.map((asset) => {
    const base = asset.path.slice(asset.path.lastIndexOf('.') + 1)
    let name = base
    for (let copy = 2; used.has(name.toLowerCase()); copy += 1) name = `${base}_${copy}`
    used.add(name.toLowerCase())
    return name
  })
}

/** Reads branch and build id from the lines that the game writes to its log at start. */
export function parseBuild(log: string, installedAt: string) {
  const find = (pattern: RegExp) => log.match(pattern)?.[1].trim() ?? ''
  const branch = find(/LogInit: Branch Name: (.+)/)
  return {
    branch: branch.split('+').pop() || 'unknown',
    // Also shown at the bottom of the game screen. Without it, the install time still tells builds apart.
    buildId: find(/[?&]ver=(\d+)/) || `installed_${installedAt.replace(/\D/g, '')}`,
    configuration: find(/LogInit: Build Configuration: (.+)/),
    engineVersion: find(/LogInit: Engine Version: (.+)/),
    compiled: find(/LogInit: Compiled \([^)]*\): (.+)/),
    installedAt,
  }
}

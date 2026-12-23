import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AssetPreviewAction,
  AssetPreviewSettings,
  AssetPreviewState,
  PreviewAsset,
} from '../../types/asset-preview'
import ToolHeader from '../common/ToolHeader'
import tool from '../common/tool.module.css'
import styles from './AssetPreviewScreen.module.css'

const EMPTY_STATE: AssetPreviewState = {
  meshPath: null,
  lods: null,
  forcedLod: null,
  bounds: null,
  boundsVisible: false,
  collision: null,
  collisionVisible: false,
  castShadow: true,
  debugInfoVisible: false,
  zOffsetMeters: 0,
  spinning: false,
}

const formatCount = (value: number | null) => value === null ? '-' : value.toLocaleString('en-US')

export default function AssetPreviewScreen() {
  const [settings, setSettings] = useState<AssetPreviewSettings | null>(null)
  const [assets, setAssets] = useState<PreviewAsset[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState<AssetPreviewState>(EMPTY_STATE)
  const [angle, setAngle] = useState(45)
  const [distance, setDistance] = useState(10)
  const cameraTarget = useRef<{ meters: number; degrees: number } | null>(null)
  const cameraMoving = useRef(false)
  const [device, setDevice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState({ text: 'Loading...', error: false })

  const loadConfig = useCallback(async () => {
    const result = await window.electronAPI.loadAssetPreview()
    setPreview(result.state)
    if (result.state.meshPath) setSelected(result.state.meshPath)
    if (!result.success || !result.settings) {
      setStatus({ text: result.error || 'Failed to load Asset Preview config.', error: true })
      return
    }
    setSettings(result.settings)
    setAssets(result.assets)
    setStatus(result.assets.length
      ? { text: `${result.assets.length} assets loaded.`, error: false }
      : { text: 'No asset list. Create it with scripts/generate-asset-preview-list.mjs, then Reload List.', error: true })
  }, [])

  useEffect(() => {
    void loadConfig()
    void window.electronAPI.getConnectionStatus().then((payload) => setDevice(payload.device))
    return window.electronAPI.onConnectionStatus((payload) => setDevice(payload.device))
  }, [loadConfig])

  const run = useCallback(async (action: AssetPreviewAction, progress: string) => {
    setBusy(true)
    setStatus({ text: progress, error: false })
    try {
      const result = await window.electronAPI.runAssetPreview(action)
      setPreview(result.state)
      setStatus({ text: result.message, error: !result.success })
      return result.success
    } catch (error) {
      setStatus({ text: error instanceof Error ? error.message : 'Command failed.', error: true })
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  const groups = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
    const result = new Map<string, PreviewAsset[]>()
    for (const asset of assets) {
      const text = asset.path.toLowerCase()
      if (!words.every((word) => text.includes(word))) continue
      const items = result.get(asset.group)
      if (items) items.push(asset)
      else result.set(asset.group, [asset])
    }
    return [...result.entries()]
  }, [assets, filter])

  const matchCount = groups.reduce((total, [, items]) => total + items.length, 0)
  const selectedVisible = groups.some(([, items]) => items.some((asset) => asset.path === selected))

  const showAsset = useCallback(async (path: string) => {
    if (!path) return
    if (await run({ type: 'show-mesh', path }, 'Loading asset...')) {
      await run({ type: 'mesh-info' }, 'Reading mesh info...')
    }
  }, [run])

  // Dragging changes the value faster than the game answers, so skip to the newest one.
  // This leaves `busy` alone because disabling the slider would end the drag.
  const moveCamera = useCallback(async (meters: number, degrees: number) => {
    setDistance(meters)
    setAngle(degrees)
    cameraTarget.current = { meters, degrees }
    if (cameraMoving.current) return
    cameraMoving.current = true
    try {
      while (cameraTarget.current) {
        const target = cameraTarget.current
        cameraTarget.current = null
        const result = await window.electronAPI.runAssetPreview({ type: 'camera', ...target })
        setStatus({ text: result.message, error: !result.success })
        if (!result.success) cameraTarget.current = null
      }
    } catch (error) {
      cameraTarget.current = null
      setStatus({ text: error instanceof Error ? error.message : 'Command failed.', error: true })
    } finally {
      cameraMoving.current = false
    }
  }, [])

  const disabled = busy || !device || !settings
  const assetDisabled = disabled || !preview.meshPath

  return (
    <div className={tool.container}>
      <ToolHeader title="Asset Preview">
        <span className={styles.muted}>{device || 'No device'}</span>
      </ToolHeader>

      <main className={styles.content}>
        <section className={styles.section}>
          <h2>Scene</h2>
          <button className={tool.primary} type="button" disabled={disabled} title={settings?.sceneCommand} onClick={() => void run({ type: 'open-scene' }, 'Opening preview scene...')}>
            Preview Scene
          </button>
        </section>

        <section className={styles.section}>
          <h2>Asset</h2>
          <div className={styles.filterRow}>
            <input
              aria-label="Filter assets"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter by name or folder"
              spellCheck={false}
            />
            <span className={styles.muted}>{matchCount} / {assets.length}</span>
          </div>
          <div className={styles.assetRow}>
            <select
              aria-label="Asset"
              value={selectedVisible ? selected : ''}
              disabled={busy || !assets.length}
              onChange={(event) => {
                setSelected(event.target.value)
                if (!disabled) void showAsset(event.target.value)
              }}
            >
              <option value="" disabled>{matchCount ? 'Choose an asset' : 'No matching assets'}</option>
              {groups.map(([group, items]) => (
                <optgroup key={group} label={group}>
                  {items.map((asset) => <option key={asset.path} value={asset.path}>{asset.name}</option>)}
                </optgroup>
              ))}
            </select>
            <button className={tool.secondary} type="button" disabled={disabled || !selectedVisible} onClick={() => void showAsset(selected)}>Show</button>
            <button className={tool.secondary} type="button" disabled={assetDisabled} onClick={() => void run({ type: 'remove' }, 'Removing asset...')}>Remove</button>
          </div>
          <div className={styles.row}>
            <button className={tool.secondary} type="button" disabled={busy} onClick={() => void loadConfig()}>Reload List</button>
            <button className={tool.secondary} type="button" onClick={() => void window.electronAPI.openAssetPreviewFolder()}>Open Config Folder</button>
          </div>
        </section>

        <section className={styles.section}>
          <h2>Mesh Info</h2>
          <div className={styles.row}>
            <span className={styles.label}>LOD</span>
            {[null, ...(preview.lods ?? []).keys()].map((index) => (
              <button
                key={index ?? 'auto'}
                className={`${tool.secondary} ${preview.meshPath && preview.forcedLod === index ? styles.active : ''}`}
                type="button"
                aria-pressed={preview.forcedLod === index}
                disabled={assetDisabled}
                onClick={() => void run({ type: 'lod', index }, 'Switching LOD...')}
              >
                {index === null ? 'Auto' : `LOD ${index}`}
              </button>
            ))}
            <button className={tool.secondary} type="button" disabled={assetDisabled} onClick={() => void run({ type: 'mesh-info' }, 'Reading mesh info...')}>Refresh Info</button>
          </div>
          <div className={styles.row}>
            <span className={styles.label}>Show</span>
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={preview.boundsVisible}
                disabled={assetDisabled}
                onChange={(event) => void run({ type: 'bounds', visible: event.target.checked }, 'Updating bounds...')}
              />
              Bounds
            </label>
            <label className={styles.toggle} title="Draws the collision of everything in the level">
              <input
                type="checkbox"
                checked={preview.collisionVisible}
                disabled={disabled}
                onChange={(event) => void run({ type: 'collision', visible: event.target.checked }, 'Updating collision...')}
              />
              Collision
            </label>
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={preview.castShadow}
                disabled={assetDisabled}
                onChange={(event) => void run({ type: 'shadow', enabled: event.target.checked }, 'Updating shadow...')}
              />
              Dynamic shadow
            </label>
          </div>
          {preview.lods && (
            <table className={styles.table}>
              <thead>
                <tr><th>LOD</th><th>Triangles</th><th>Of LOD 0</th><th>Vertices</th><th>Sections</th></tr>
              </thead>
              <tbody>
                {preview.lods.map((lod, index) => {
                  const base = preview.lods?.[0].triangles
                  return (
                    <tr key={index} className={preview.forcedLod === index ? styles.activeRow : undefined}>
                      <td>{index}</td>
                      <td>{formatCount(lod.triangles)}</td>
                      <td>{base && lod.triangles !== null ? `${Math.round(lod.triangles / base * 100)}%` : '-'}</td>
                      <td>{formatCount(lod.vertices)}</td>
                      <td>{formatCount(lod.sections)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          {preview.collision && (
            <table className={styles.table}>
              <thead>
                <tr><th>Collision</th><th>Shape type</th><th>Complex verts</th><th>Mode</th><th>Asset default</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td>{formatCount(preview.collision.shapeCount)}</td>
                  <td>{preview.collision.shapeTypes.join(', ') || 'None'}</td>
                  <td>{formatCount(preview.collision.complexVertices)}</td>
                  <td>{preview.collision.mode}</td>
                  <td>{preview.collision.enabled}</td>
                </tr>
              </tbody>
            </table>
          )}
          {preview.bounds && (
            <span className={styles.muted}>
              Size {preview.bounds.extent.map((value) => (value * 2 / 100).toFixed(2)).join(' x ')} m
            </span>
          )}
        </section>

        <section className={styles.section}>
          <h2>Camera</h2>
          <div className={styles.row}>
            <label className={styles.label} htmlFor="camera-angle">Look down</label>
            <input
              id="camera-angle"
              className={styles.slider}
              type="range"
              min={0}
              max={90}
              value={angle}
              disabled={disabled}
              onChange={(event) => void moveCamera(distance, Number(event.target.value))}
            />
            <output className={styles.value} htmlFor="camera-angle">{angle}°</output>
          </div>
          <div className={styles.row}>
            <label className={styles.label} htmlFor="camera-distance">Distance</label>
            <input
              id="camera-distance"
              className={styles.slider}
              type="range"
              min={10}
              max={200}
              value={distance}
              disabled={disabled}
              onChange={(event) => void moveCamera(Number(event.target.value), angle)}
            />
            <output className={styles.value} htmlFor="camera-distance">{distance} m</output>
          </div>
          <div className={styles.row}>
            <button className={tool.secondary} type="button" disabled={disabled} onClick={() => void moveCamera(distance, angle)}>Preview Camera</button>
            <button className={tool.secondary} type="button" disabled={disabled} onClick={() => void run({ type: 'exit-camera' }, 'Leaving debug camera...')}>Game Camera</button>
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={preview.debugInfoVisible}
                disabled={disabled}
                onChange={(event) => void run({ type: 'debug-info', visible: event.target.checked }, 'Updating debug camera info...')}
              />
              Debug camera info
            </label>
          </div>
        </section>

        <section className={styles.section}>
          <h2>Transform</h2>
          {settings && (
            <div className={styles.row}>
              <button className={tool.secondary} type="button" disabled={assetDisabled} onClick={() => void run({ type: 'move-z', meters: settings.zStepMeters }, 'Moving up...')}>Z +{settings.zStepMeters} m</button>
              <button className={tool.secondary} type="button" disabled={assetDisabled} onClick={() => void run({ type: 'move-z', meters: -settings.zStepMeters }, 'Moving down...')}>Z -{settings.zStepMeters} m</button>
              <span className={styles.muted}>Height {preview.zOffsetMeters} m</span>
            </div>
          )}
          {settings && (
            <div className={styles.row}>
              <button className={tool.secondary} type="button" disabled={assetDisabled} onClick={() => void run({ type: 'rotate', degrees: settings.rotateStepDegrees }, 'Rotating...')}>Rotate +{settings.rotateStepDegrees}°</button>
              <button className={tool.secondary} type="button" disabled={assetDisabled} onClick={() => void run({ type: 'rotate', degrees: -settings.rotateStepDegrees }, 'Rotating...')}>Rotate -{settings.rotateStepDegrees}°</button>
              <label className={styles.toggle}>
                <input
                  type="checkbox"
                  checked={preview.spinning}
                  disabled={assetDisabled}
                  onChange={(event) => void run({ type: 'spin', enabled: event.target.checked }, 'Updating rotation...')}
                />
                Constant rotation
              </label>
            </div>
          )}
        </section>
      </main>

      <footer className={`${styles.status} ${status.error ? styles.statusError : ''}`} role="status" title={status.text}>{status.text}</footer>
    </div>
  )
}

import { execFile, spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { folderNames, parseBuild, selectAssets, type MeshSelection } from '../services/mesh-check'
import type { AssetPreviewAction, AssetPreviewState, PreviewAsset } from '../types/asset-preview'
import type { MeshCheckBuild, MeshCheckProgress, MeshCheckResult, MeshCheckRun } from '../types/mesh-check'
import type { EnvProfile } from '../types/profile'
import { quoteShell, resolveDevice, sendConsoleCommand, shell } from './adb'
import { AssetPreviewService, loadPreviewAssets, loadPreviewSettings } from './asset-preview'
import { getHomeDir, resolveProfile, writeFileAtomic } from './config-store'
import { ensureDir, getCliPath, getSkillsDir } from './paths'
import { captureFrame, clearBottom, encodePng, litShare, type ScreenImage } from './screen-image'

/**
 * Static mesh check: shows the meshes of the asset list one after the other, alone on a black screen, and writes
 * their pictures, LODs, bounds and collision to
 *
 *   <output>/<branch>/<build id>/<yyyyMMddHHmm>/
 *
 * The runner is a detached process, so a long run does not need the app or the AI client.
 */

const VIEW = { degrees: 20, yaw: 45 }
/** The build shows its version and frame rate here; without it, pictures of two runs would always differ. */
const VERSION_TEXT_SHARE = 0.03
/** The HUD covers far more than this, and the pen icon of a Samsung tablet far less. */
const EMPTY_SCREEN_SHARE = 0.01
const REPORT_EVERY = 25
/** A single asset takes seconds, so a runner that is silent for longer is gone. */
const SILENT_MS = 3 * 60_000

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const folderName = (value: string) => value.replace(/[^\w.-]+/g, '_').replace(/^[_.]+|[_.]+$/g, '') || 'unknown'
const lastRunPath = () => path.join(getHomeDir(), 'static-mesh-check-last-run.txt')
const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf-8')) as T

export interface MeshCheckOptions extends MeshSelection {
  /** Check the same assets as this earlier run. */
  sameAs?: string
  /** Continue this stopped run. */
  resume?: string
  outputDir?: string
  profile?: string
  device?: string
}

export async function startMeshCheck(options: MeshCheckOptions): Promise<{ runDir: string; assets: number }> {
  const serial = await resolveDevice(options.device)
  const profile = resolveProfile(options.profile)
  if (!await isGameRunning(profile, serial)) throw new Error('The game is not running. Start it and wait for the lobby, then try again.')
  const active = getMeshCheckProgress()
  if (active?.progress.state === 'running' && active.progress.serial === serial) {
    throw new Error(`A static mesh check is already running on this device: ${active.runDir}`)
  }

  let runDir = options.resume ? path.resolve(options.resume) : ''
  let run: MeshCheckRun
  if (runDir) {
    run = readRun(runDir)
    const build = await identifyBuild(profile, serial)
    if (build.buildId !== run.build.buildId) {
      throw new Error(`That run checked build ${run.build.buildId}, but ${build.buildId} is installed now. Start a new run with sameAs instead.`)
    }
    fs.rmSync(path.join(runDir, 'stop'), { force: true })
  } else {
    run = await prepareRun(options, profile, serial)
    runDir = createRunFolder(options, run)
  }
  writeProgress(runDir, { state: 'running', pid: 0, serial, done: readResults(runDir).length, total: run.assets.length })
  ensureDir(getHomeDir())
  fs.writeFileSync(lastRunPath(), runDir)

  const log = fs.openSync(path.join(runDir, 'runner.log'), 'a')
  const child = spawn(process.execPath, [getCliPath(), 'mesh-check', runDir, serial, profile.id], {
    cwd: getHomeDir(),
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
    // Lets the packaged EXE act as plain Node; ignored by a real Node binary.
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  child.on('error', () => undefined)
  child.unref()
  fs.closeSync(log)
  return { runDir, assets: run.assets.length }
}

/** The given run, or the last one started on this computer. */
export function getMeshCheckProgress(runDir?: string): { runDir: string; progress: MeshCheckProgress } | null {
  const directory = runDir ? path.resolve(runDir) : fs.existsSync(lastRunPath()) ? fs.readFileSync(lastRunPath(), 'utf-8').trim() : ''
  const file = path.join(directory, 'progress.json')
  if (!directory || !fs.existsSync(file)) return null
  const progress = readJson<MeshCheckProgress>(file)
  if (progress.state === 'running' && Date.now() - Date.parse(progress.updatedAt) > SILENT_MS) {
    return { runDir: directory, progress: { ...progress, state: 'stopped', message: 'The runner is gone. Continue with resume.' } }
  }
  return { runDir: directory, progress }
}

export function requestMeshCheckStop(runDir: string): void {
  fs.writeFileSync(path.join(runDir, 'stop'), '')
}

export function writeMeshCheckReport(runDir: string): Promise<string> {
  const script = path.join(getSkillsDir(), 'static-mesh-check', 'report.mjs')
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [script, runDir], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message))
      else resolve(stdout.trim())
    })
  })
}

async function isGameRunning(profile: EnvProfile, serial: string): Promise<boolean> {
  return Boolean((await shell(`pidof ${quoteShell(profile.packageName)}; true`, serial)).trim())
}

async function identifyBuild(profile: EnvProfile, serial: string): Promise<MeshCheckBuild> {
  const installedAt = (await shell(`dumpsys package ${quoteShell(profile.packageName)} | grep lastUpdateTime; true`, serial))
    .match(/lastUpdateTime=([\d-]+ [\d:]+)/)?.[1] ?? ''
  const logs = `${profile.androidSavedPath.replace(/\/+$/, '')}/Logs`
  // The newest log belongs to the running game. Its first lines name the build.
  const log = await shell(
    `cd ${quoteShell(logs)} && grep -E "LogInit: |[?&]ver=[0-9]" "$(ls -t *.log | head -1)" | head -400; true`,
    serial,
  )
  return parseBuild(log, installedAt)
}

async function prepareRun(options: MeshCheckOptions, profile: EnvProfile, serial: string): Promise<MeshCheckRun> {
  let assets: PreviewAsset[]
  let selection: string
  if (options.sameAs) {
    const earlier = readRun(path.resolve(options.sameAs))
    assets = earlier.assets
    selection = `same as ${earlier.build.buildId}: ${earlier.selection}`
  } else {
    const list = loadPreviewAssets()
    if (!list.length) throw new Error('There is no asset list. Create it with scripts/generate-asset-preview-list.mjs, see SKILL.md.')
    assets = selectAssets(list, options)
    selection = options.names?.length ? 'chosen by name'
      : [options.max > 0 ? `up to ${options.max}` : 'all', options.filter && `matching "${options.filter}"`].filter(Boolean).join(' ')
  }
  if (!assets.length) throw new Error('No asset matches.')
  const property = (name: string) => shell(`getprop ${name}`, serial)
  return {
    format: 1,
    createdAt: new Date().toISOString(),
    build: await identifyBuild(profile, serial),
    device: { model: await property('ro.product.model'), android: await property('ro.build.version.release') },
    view: VIEW,
    selection,
    assets,
  }
}

function createRunFolder(options: MeshCheckOptions, run: MeshCheckRun): string {
  const root = path.resolve(options.outputDir || path.join(getHomeDir(), 'runs', 'static-mesh-check'))
  const pad = (value: number) => String(value).padStart(2, '0')
  const date = new Date(run.createdAt)
  const time = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate()), pad(date.getHours()), pad(date.getMinutes())].join('')
  const parent = path.join(root, folderName(run.build.branch), folderName(run.build.buildId))
  let directory = path.join(parent, time)
  for (let copy = 2; fs.existsSync(directory); copy += 1) directory = path.join(parent, `${time}_${copy}`)
  ensureDir(directory)
  fs.writeFileSync(path.join(directory, 'run.json'), JSON.stringify(run, null, 1))
  return directory
}

function readRun(runDir: string): MeshCheckRun {
  const file = path.join(runDir, 'run.json')
  if (!fs.existsSync(file)) throw new Error(`Not a static mesh check run: ${runDir}`)
  return readJson<MeshCheckRun>(file)
}

function readResults(runDir: string): MeshCheckResult[] {
  const file = path.join(runDir, 'assets.jsonl')
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf-8').split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line) as MeshCheckResult]
    } catch {
      return [] // The last line of an interrupted run can be cut off.
    }
  })
}

function writeProgress(runDir: string, progress: Omit<MeshCheckProgress, 'updatedAt'>): void {
  writeFileAtomic(path.join(runDir, 'progress.json'), JSON.stringify({ ...progress, updatedAt: new Date().toISOString() }))
}

/** Checks every asset of the run that has no result yet. Runs in the detached process. */
export async function runMeshCheck(runDir: string, serial: string, profileId: string): Promise<void> {
  const run = readRun(runDir)
  const profile = resolveProfile(profileId)
  const settings = loadPreviewSettings()
  const service = new AssetPreviewService()
  const folders = folderNames(run.assets)
  const earlier = readResults(runDir)
  // A killed run can leave half a line, and the next result must not be added to it.
  if (earlier.length) writeFileAtomic(path.join(runDir, 'assets.jsonl'), earlier.map((result) => `${JSON.stringify(result)}\n`).join(''))
  const finished = new Set(earlier.map((result) => result.path))
  const progress = { pid: process.pid, serial, total: run.assets.length }
  const stopRequested = () => fs.existsSync(path.join(runDir, 'stop'))
  let state: MeshCheckProgress['state'] = 'finished'
  let message: string | undefined
  let sceneReady = false

  const act = async (action: AssetPreviewAction): Promise<AssetPreviewState> => {
    const result = await service.run(serial, settings, action)
    if (!result.success) throw new Error(result.message)
    return result.state
  }
  const capture = async (): Promise<ScreenImage> => {
    const image = await captureFrame(serial)
    clearBottom(image, VERSION_TEXT_SHARE)
    return image
  }

  /** A fresh scene, so nothing from the user or an earlier run is left in it, with everything hidden. */
  const prepareScene = async () => {
    await act({ type: 'open-scene' })
    // Parts of the level and the HUD appear after the map itself.
    await wait(6000)
    // This one is also what the flyby uses: the game logs an idle player out after an hour.
    await sendConsoleCommand('ToggleAFK false', serial)
    await act({ type: 'isolate' })
    await wait(1000)
    const screen = await capture()
    aspect = screen.width / screen.height
    emptyShare = litShare(screen)
    if (emptyShare > EMPTY_SCREEN_SHARE) {
      throw new Error(`The preview scene could not be cleared: ${(emptyShare * 100).toFixed(1)}% of the screen still shows something.`)
    }
    sceneReady = true
  }

  const checkAsset = async (asset: PreviewAsset, folder: string): Promise<MeshCheckResult> => {
    const started = Date.now()
    const images: Record<string, string> = {}
    const save = async (view: string, file: string) => {
      const image = await capture()
      ensureDir(path.join(runDir, folder))
      fs.writeFileSync(path.join(runDir, folder, file), encodePng(image))
      images[view] = `${folder}/${file}`
      return litShare(image)
    }
    const finish = (status: MeshCheckResult['status'], state?: AssetPreviewState, note?: string): MeshCheckResult => ({
      ...asset,
      status,
      ...(note ? { note } : {}),
      lods: state?.lods ?? [],
      bounds: state?.bounds ?? null,
      collision: state?.collision ?? null,
      images,
      seconds: Math.round((Date.now() - started) / 100) / 10,
    })

    const shown = await service.run(serial, settings, { type: 'show-mesh', path: asset.path })
    if (!shown.success) {
      if (/is not in the installed build/.test(shown.message)) return finish('missing')
      if (/^Invalid asset path/.test(shown.message)) return finish('failed', undefined, shown.message)
      throw new Error(shown.message)
    }
    if (!shown.state.bounds) return finish('failed', shown.state, 'The game did not report bounds.')
    await act({ type: 'fit-camera', ...run.view, aspect })
    const details = await act({ type: 'mesh-info' })
    const lods = details.lods ?? []

    const notes: string[] = []
    if (lods.some((lod) => lod.triangles === null)) notes.push('Some triangle counts are missing.')
    for (let index = 0; index < lods.length; index += 1) {
      await act({ type: 'lod', index })
      await wait(250)
      if (await save(`LOD${index}`, `lod${index}.png`) < emptyShare + 0.0002) notes.push(`LOD${index} shows nothing.`)
      if (index === 0) {
        // Everything else is hidden, so the engine draws the collision of this mesh only.
        await act({ type: 'bounds', visible: true })
        await act({ type: 'collision', visible: true })
        await wait(250)
        await save('Collision', 'collision.png')
        await act({ type: 'collision', visible: false })
        await act({ type: 'bounds', visible: false })
      }
    }
    return finish('ok', details, notes.join(' '))
  }

  let aspect = 1.6
  /** What is lit without any mesh, such as the pen icon of a tablet. */
  let emptyShare = 0
  let done = finished.size
  try {
    for (let index = 0; index < run.assets.length; index += 1) {
      const asset = run.assets[index]
      if (finished.has(asset.path)) continue
      if (stopRequested()) {
        state = 'stopped'
        message = 'Stopped on request. Continue with resume.'
        break
      }
      writeProgress(runDir, { ...progress, state: 'running', done, current: asset.name })
      let result: MeshCheckResult | null = null
      for (let attempt = 1; !result; attempt += 1) {
        try {
          if (!sceneReady) await prepareScene()
          result = await checkAsset(asset, folders[index])
        } catch (error) {
          sceneReady = false
          const reason = error instanceof Error ? error.message : String(error)
          console.log(`${new Date().toISOString()} ${asset.name}, attempt ${attempt}: ${reason}`)
          if (!await isGameRunning(profile, serial)) {
            throw new Error(`The game stopped at ${asset.name}. It may have crashed.`)
          }
          if (attempt === 2) {
            // One bad asset must not end the run, but a scene that does not open would fail for all of them.
            await prepareScene()
            result = { ...asset, status: 'failed', note: reason, lods: [], bounds: null, collision: null, images: {}, seconds: 0 }
          }
        }
      }
      fs.appendFileSync(path.join(runDir, 'assets.jsonl'), `${JSON.stringify(result)}\n`)
      done += 1
      if (done % REPORT_EVERY === 0) await writeMeshCheckReport(runDir).catch((error: Error) => console.log(error.message))
    }
  } catch (error) {
    state = 'failed'
    message = error instanceof Error ? error.message : String(error)
  }

  // A fresh scene shows the level, the HUD and the messages again.
  if (await isGameRunning(profile, serial).catch(() => false)) {
    await sendConsoleCommand('EnableAllScreenMessages', serial).catch(() => undefined)
    await service.run(serial, settings, { type: 'open-scene' })
  }
  writeProgress(runDir, { ...progress, state, done, message })
  console.log(await writeMeshCheckReport(runDir).catch((error: Error) => error.message))
}

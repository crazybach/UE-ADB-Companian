import fs from 'fs'
import path from 'path'
import {
  addTriangleCounts,
  buildBoundsCommands,
  buildCameraCommand,
  buildFitCommand,
  FIT_FIELD_OF_VIEW,
  buildLocationCommand,
  buildRotateCommand,
  isValidAssetPath,
  parseBounds,
  parseCollision,
  parseGetAll,
  parseMeshList,
  parsePreviewAssets,
  parsePreviewSettings,
} from '../services/asset-preview'
import type {
  CollisionKind,
  AssetPreviewAction,
  AssetPreviewActionResult,
  AssetPreviewSettings,
  AssetPreviewState,
  MeshBounds,
  MeshCollision,
  MeshLod,
  PreviewAsset,
} from '../types/asset-preview'
import { quoteShell, shell } from './adb'
import { ensureDir } from './paths'
import { getDataPath, getShortcutsPath } from './shortcuts'

const OBJECT_NOT_FOUND = 'Failed to find an object named'
const ACTOR_LOST = 'The preview asset is no longer in the level. Choose it again.'

/** Gives the render thread time to log a frame before the next command. */
const NEXT_FRAMES = Symbol('next frames')
type ScriptStep = string | typeof NEXT_FRAMES

const COLLISION_NOTE: Record<CollisionKind, string> = {
  shapes: 'Collision shown for the whole level.',
  triangles: 'Collision shown, but not for this mesh: it collides with its own triangles, which packaged builds cannot draw.',
  none: 'Collision shown, but this mesh has no simple collision shapes.',
}

/** The sun and the sky light every mesh the same way. Lamps of the level stay off. */
const LIGHTS = ['DirectionalLight', 'SkyLight']
const DEBUG_CAMERA_QUERY = 'getall DebugCameraController Player'

const DEBUG_HUD_QUERY = 'getall DebugCameraHUD bShowHUD'
const DEBUG_PAWN_QUERY = 'getall DebugCameraController SpectatorPawn'

function findDebugPawn(lines: string[]): string | null {
  const pawns = parseGetAll(lines, 'SpectatorPawn').flatMap((row) => row.value.match(/'([^']+)'/)?.[1] ?? [])
  return pawns[0] ?? null
}

function hasDebugCamera(lines: string[]): boolean {
  return parseGetAll(lines, 'Player').some((row) => row.value !== '' && row.value !== 'None')
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function getAssetPreviewDir(): string {
  // Next to the shared shortcuts folder, so it can be edited or replaced the same way.
  return path.join(path.dirname(getShortcutsPath()), 'asset-preview')
}

/** Copies the bundled default into the config folder on first use. False when there is neither. */
function seedConfigFile(filename: string): boolean {
  const configPath = path.join(getAssetPreviewDir(), filename)
  if (fs.existsSync(configPath)) return true
  const defaultPath = path.join(getDataPath(), 'asset-preview', filename)
  if (!fs.existsSync(defaultPath)) return false
  ensureDir(path.dirname(configPath))
  fs.copyFileSync(defaultPath, configPath)
  return true
}

function readConfigFile(filename: string): unknown {
  if (!seedConfigFile(filename)) throw new Error(`${filename} is missing.`)
  const configPath = path.join(getAssetPreviewDir(), filename)
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8').replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(`${filename}: ${error instanceof Error ? error.message : 'invalid JSON'}`)
  }
}

export function loadPreviewSettings(): AssetPreviewSettings {
  return parsePreviewSettings(readConfigFile('settings.json'))
}

export function loadPreviewAssets(): PreviewAsset[] {
  // The list names internal game assets, so it is not in the repository and may be absent.
  return seedConfigFile('static-meshes.json') ? parsePreviewAssets(readConfigFile('static-meshes.json')) : []
}

function objectName(objectPath: string): string {
  return objectPath.slice(objectPath.lastIndexOf('.') + 1)
}

interface Session {
  serial: string
  actor: string
  meshPath: string | null
  zOffsetMeters: number
  spinning: boolean
  rotator: string | null
  lods: MeshLod[] | null
  forcedLod: number | null
  bounds: MeshBounds | null
  boundsVisible: boolean
  boundsBox: string | null
  collision: MeshCollision | null
  castShadow: boolean
}

/** The preview actor vanished, normally because the game changed map or restarted. */
class ActorLostError extends Error {}

/**
 * Drives one preview actor in the running game with engine console commands.
 * Replies are read back from logcat, so every action reports what really happened.
 */
export class AssetPreviewService {
  private session: Session | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private markerId = 0
  private collisionVisible = false
  /** The debug camera pawn whose camera boom has been removed. */
  private boomlessPawn: string | null = null
  private debugInfoVisible = false

  getState(): AssetPreviewState {
    return {
      meshPath: this.session?.meshPath ?? null,
      zOffsetMeters: this.session?.zOffsetMeters ?? 0,
      spinning: this.session?.spinning ?? false,
      lods: this.session?.lods ?? null,
      forcedLod: this.session?.forcedLod ?? null,
      bounds: this.session?.bounds ?? null,
      boundsVisible: this.session?.boundsVisible ?? false,
      collision: this.session?.collision ?? null,
      collisionVisible: this.collisionVisible,
      castShadow: this.session?.castShadow ?? true,
      debugInfoVisible: this.debugInfoVisible,
    }
  }

  run(serial: string, settings: AssetPreviewSettings, action: AssetPreviewAction): Promise<AssetPreviewActionResult> {
    const task = this.queue.then(async (): Promise<AssetPreviewActionResult> => {
      try {
        if (this.session && this.session.serial !== serial) this.session = null
        const message = await this.execute(serial, settings, action)
        return { success: true, message, state: this.getState() }
      } catch (error) {
        if (error instanceof ActorLostError) this.session = null
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Asset Preview command failed.',
          state: this.getState(),
        }
      }
    })
    this.queue = task
    return task
  }

  private async execute(serial: string, settings: AssetPreviewSettings, action: AssetPreviewAction): Promise<string> {
    switch (action.type) {
      case 'open-scene':
        return this.openScene(serial, settings)
      case 'show-mesh':
        return this.showMesh(serial, settings, action.path)
      case 'mesh-info':
        return this.readMeshInfo(serial)
      case 'lod':
        return this.setLod(serial, action.index)
      case 'bounds':
        return this.setBounds(serial, action.visible)
      case 'collision':
        return this.setCollision(serial, action.visible)
      case 'shadow': {
        const session = this.requireSession()
        await this.call(serial, [`ke ${session.actor}.StaticMeshComponent0 SetCastShadow ${action.enabled}`])
        session.castShadow = action.enabled
        return action.enabled ? 'Dynamic shadow on.' : 'Dynamic shadow off.'
      }
      case 'debug-info':
        this.debugInfoVisible = action.visible
        await this.query(serial, this.buildDebugInfoCommands(await this.query(serial, [DEBUG_HUD_QUERY])))
        return action.visible ? 'Debug camera info shown.' : 'Debug camera info hidden.'
      case 'camera':
        await this.moveCamera(serial, buildCameraCommand(settings, action.meters, action.degrees))
        return `Camera ${action.meters} m away, looking down ${action.degrees} degrees.`
      case 'fit-camera': {
        const session = this.requireSession()
        if (!session.bounds) throw new Error('The game did not report bounds for this mesh.')
        await this.moveCamera(serial, buildFitCommand(settings, session.bounds, action, session.zOffsetMeters))
        // An exec of the active player controller, so it has to follow the start of the debug camera.
        await this.query(serial, [`fov ${FIT_FIELD_OF_VIEW}`])
        return 'Camera fitted to the bounds of the mesh.'
      }
      case 'isolate':
        return this.isolate(serial)
      case 'exit-camera':
        await this.leaveDebugCamera(serial)
        return 'Returned to the game camera.'
      case 'move-z': {
        const session = this.requireSession()
        const next = session.zOffsetMeters + action.meters
        await this.call(serial, [buildLocationCommand(session.actor, settings, next)])
        session.zOffsetMeters = next
        return `Height offset ${next} m.`
      }
      case 'rotate':
        await this.call(serial, [buildRotateCommand(this.requireSession().actor, action.degrees)])
        return `Rotated ${action.degrees} degrees.`
      case 'spin':
        return this.setSpin(serial, settings, action.enabled)
      case 'remove': {
        const session = this.requireSession()
        await this.call(serial, [`ke ${session.actor} K2_DestroyActor`])
        this.session = null
        return 'Preview asset removed.'
      }
    }
  }

  private async moveCamera(serial: string, move: string): Promise<void> {
    // Sliders send this repeatedly, so check and move in one round trip.
    const lines = await this.query(serial, [DEBUG_CAMERA_QUERY, DEBUG_PAWN_QUERY, move])
    const active = hasDebugCamera(lines)
    if (!active || findDebugPawn(lines) !== this.boomlessPawn) await this.prepareDebugCamera(serial, active, move)
  }

  /**
   * Hides every actor at once and shows only the sun, the sky light and the preview asset again. The HUD command belongs to
   * the player controller, which the debug camera replaces, so that camera has to be off for a moment.
   */
  private async isolate(serial: string): Promise<string> {
    await this.leaveDebugCamera(serial)
    const lines = await this.query(serial, [
      'ToggleBattleHUDVisibility',
      'DisableAllScreenMessages',
      ...LIGHTS.map((name) => `getall ${name} bHidden`),
    ])
    const lights = parseGetAll(lines, 'bHidden').filter((row) => row.value === 'False').map((row) => row.object)
    const visible = this.session ? [...lights, this.session.actor] : lights
    await this.call(serial, [
      'ke * SetActorHiddenInGame true',
      ...visible.map((object) => `ke ${object} SetActorHiddenInGame false`),
    ], 20_000)
    return 'Only the preview asset is visible. Open the preview scene to see the level again.'
  }

  private requireSession(): Session {
    if (!this.session) throw new Error('Choose an asset first.')
    return this.session
  }

  private async openScene(serial: string, settings: AssetPreviewSettings): Promise<string> {
    // The debug camera replaces the player controller, which is what receives this cheat.
    await this.leaveDebugCamera(serial)
    await this.setCollision(serial, false)
    const since = await this.send(serial, [settings.sceneCommand])
    this.session = null
    const loaded = `Load map complete ${settings.sceneMap}`
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      await wait(1000)
      const lines = await this.readLog(serial, since)
      if (lines.some((line) => line.includes(loaded))) return 'Preview scene loaded.'
    }
    throw new Error('The preview scene did not load. Check that the game is open and past the login screen.')
  }

  private async showMesh(serial: string, settings: AssetPreviewSettings, meshPath: string): Promise<string> {
    if (!isValidAssetPath(meshPath)) throw new Error(`Invalid asset path: ${meshPath}`)
    if (this.session) {
      try {
        return await this.applyMesh(serial, this.session, meshPath)
      } catch (error) {
        if (!(error instanceof ActorLostError)) throw error
        this.session = null
      }
    }
    this.session = await this.spawnActor(serial, settings)
    return this.applyMesh(serial, this.session, meshPath)
  }

  private async spawnActor(serial: string, settings: AssetPreviewSettings): Promise<Session> {
    const list = 'getall StaticMeshActor StaticMeshComponent'
    const before = new Set(parseGetAll(await this.query(serial, [list]), 'StaticMeshComponent').map((row) => row.object))
    const after = parseGetAll(
      await this.query(serial, ['summon /Script/Engine.StaticMeshActor', list]),
      'StaticMeshComponent',
    )
    const created = after.filter((row) => !before.has(row.object))
    if (created.length !== 1) throw new Error('Could not create the preview actor. Open the preview scene and try again.')
    const actor = created[0].object
    await this.call(serial, [
      `ke ${actor} SetMobility Movable`,
      `ke ${actor} K2_SetActorRotation (Pitch=0,Yaw=0,Roll=0) true`,
      buildLocationCommand(actor, settings, 0),
    ])
    return {
      serial,
      actor,
      meshPath: null,
      zOffsetMeters: 0,
      spinning: false,
      rotator: null,
      lods: null,
      forcedLod: null,
      bounds: null,
      boundsVisible: false,
      boundsBox: null,
      collision: null,
      castShadow: true,
    }
  }

  private async applyMesh(serial: string, session: Session, meshPath: string): Promise<string> {
    const component = `${session.actor}.StaticMeshComponent0`
    const name = meshPath.slice(meshPath.lastIndexOf('.') + 1)
    const lines = await this.query(serial, [
      `ke ${component} SetStaticMesh ${meshPath}`,
      `getall StaticMeshComponent StaticMesh outer=${objectName(session.actor)}`,
      `getall StaticMesh ExtendedBounds name=${name}`,
      `getall BodySetup AggGeom outer=${name}`,
      `getall BodySetup CollisionTraceFlag outer=${name}`,
      `getall BodySetup DefaultInstance outer=${name}`,
    ], 20_000)
    if (lines.some((line) => line.includes(OBJECT_NOT_FOUND))) throw new ActorLostError(ACTOR_LOST)
    const shown = parseGetAll(lines, 'StaticMesh').find((row) => row.object === component)
    if (!shown?.value.includes(meshPath)) {
      // A missing asset clears the mesh, so put the last working one back.
      if (session.meshPath) await this.call(serial, [`ke ${component} SetStaticMesh ${session.meshPath}`])
      throw new Error(`${name} is not in the installed build.`)
    }
    session.meshPath = meshPath
    session.lods = null
    const bounds = parseGetAll(lines, 'ExtendedBounds').find((row) => row.object === meshPath)
    session.bounds = bounds ? parseBounds(bounds.value) : null
    const readBody = (property: string) =>
      parseGetAll(lines, property).find((row) => row.object.startsWith(`${meshPath}:`))?.value
    const shapes = readBody('AggGeom')
    session.collision = shapes === undefined ? null : parseCollision(
      shapes,
      readBody('CollisionTraceFlag') ?? '',
      readBody('DefaultInstance') ?? '',
    )
    if (session.forcedLod !== null) await this.setLod(serial, null)
    if (session.boundsVisible) await this.setBounds(serial, session.bounds !== null)
    return `Showing ${name}.`
  }

  /**
   * The engine has no command that prints triangle counts for a normal mesh, but it
   * logs them for instanced ones, so a one-instance copy is drawn at each LOD for a moment.
   */
  private async readMeshInfo(serial: string): Promise<string> {
    const session = this.requireSession()
    const meshPath = session.meshPath
    if (!meshPath) throw new Error('Choose an asset first.')
    const row = parseMeshList(await this.query(serial, ['ListStaticMeshes -csv']), meshPath)
    if (!row) throw new Error('The game did not report details for this mesh.')
    const { lods, shapeCount, complexVertices } = row
    session.lods = lods
    if (session.collision) session.collision = { ...session.collision, shapeCount, complexVertices }

    const probe = await this.addComponent(serial, session, 'HierarchicalInstancedStaticMeshComponent', 'StaticMesh')
    try {
      const lines = await this.query(serial, [
        `ke ${probe} SetCollisionEnabled NoCollision`,
        `ke ${probe} SetStaticMesh ${meshPath}`,
        `ke ${probe} AddInstance () false`,
        ...lods.flatMap<ScriptStep>((_, index) => [`foliage.ForceLOD ${index}`, 'foliage.LogFoliageFrame', NEXT_FRAMES]),
        'foliage.ForceLOD -1',
      ], 20_000)
      session.lods = addTriangleCounts(lods, lines, meshPath)
    } finally {
      await this.query(serial, [`ke ${probe} K2_DestroyComponent ${probe}`])
    }
    if (session.lods.some((lod) => lod.triangles === null)) {
      return 'Triangle counts need the asset in view. Press Preview Camera, then Refresh Info.'
    }
    return `${objectName(meshPath)}: ${lods.length} LOD${lods.length === 1 ? '' : 's'}.`
  }

  private async setLod(serial: string, index: number | null): Promise<string> {
    const session = this.requireSession()
    // The engine counts from 1 here, and 0 means automatic.
    await this.call(serial, [`ke ${session.actor}.StaticMeshComponent0 SetForcedLodModel ${index === null ? 0 : index + 1}`])
    session.forcedLod = index
    return index === null ? 'LOD is chosen by distance.' : `Showing LOD ${index}.`
  }

  private async setBounds(serial: string, visible: boolean): Promise<string> {
    const session = this.requireSession()
    if (visible) {
      if (!session.bounds) throw new Error('The game did not report bounds for this mesh.')
      if (!session.boundsBox) {
        session.boundsBox = await this.addComponent(serial, session, 'BoxComponent', 'BoxExtent')
        await this.call(serial, [
          `ke ${session.boundsBox} SetCollisionEnabled NoCollision`,
          `set ${session.boundsBox} ShapeColor (R=0,G=255,B=0,A=255)`,
        ])
      }
      await this.call(serial, buildBoundsCommands(session.boundsBox, session.bounds))
    }
    if (session.boundsBox) await this.call(serial, [`ke ${session.boundsBox} SetHiddenInGame ${!visible} false`])
    session.boundsVisible = visible
    return visible ? 'Bounds shown.' : 'Bounds hidden.'
  }

  private async setCollision(serial: string, visible: boolean): Promise<string> {
    // 2 hands the flag back to the engine default.
    const value = visible ? 1 : 2
    const lines = await this.query(serial, [`ShowFlag.Collision ${value}`])
    if (!lines.some((line) => line.includes(`ShowFlag.Collision = "${value}"`))) {
      throw new Error('This build cannot show collision.')
    }
    this.collisionVisible = visible
    return visible ? COLLISION_NOTE[this.session?.collision?.kind ?? 'shapes'] : 'Collision hidden.'
  }

  /** Attaches a component to the preview actor and returns its object path. */
  private async addComponent(serial: string, session: Session, className: string, property: string): Promise<string> {
    const lines = await this.call(serial, [
      `ke ${session.actor} AddComponentByClass /Script/Engine.${className} false () false`,
      `getall ${className} ${property} outer=${objectName(session.actor)}`,
    ])
    const created = parseGetAll(lines, property).filter((row) => row.object.startsWith(`${session.actor}.`)).pop()
    if (!created) throw new Error(`This build could not create a ${className}.`)
    return created.object
  }

  private async setSpin(serial: string, settings: AssetPreviewSettings, enabled: boolean): Promise<string> {
    const session = this.requireSession()
    if (!session.rotator) {
      if (!enabled) return 'Rotation stopped.'
      session.rotator = await this.addComponent(serial, session, 'RotatingMovementComponent', 'RotationRate')
    }
    const rate = enabled ? settings.spinDegreesPerSecond : 0
    await this.query(serial, [`set ${session.rotator} RotationRate (Pitch=0,Yaw=${rate},Roll=0)`])
    session.spinning = enabled
    return enabled ? `Rotating at ${rate} degrees per second.` : 'Rotation stopped.'
  }

  /** toggledebugcamera only toggles, so check the current state before sending it. */
  private async leaveDebugCamera(serial: string): Promise<void> {
    if (!hasDebugCamera(await this.query(serial, [DEBUG_CAMERA_QUERY]))) return
    const lines = await this.query(serial, ['toggledebugcamera', DEBUG_CAMERA_QUERY])
    if (hasDebugCamera(lines)) throw new Error('The debug camera did not stop.')
  }

  /**
   * Starts the debug camera if needed and sets up its new pawn. The game's spectator pawn
   * carries its camera on a boom, well behind and above the position given to
   * debugcamsettransform, so the view misses its target until the boom is removed.
   */
  private async prepareDebugCamera(serial: string, active: boolean, move: string): Promise<void> {
    const lines = await this.query(serial, [
      ...(active ? [] : ['toggledebugcamera']),
      DEBUG_CAMERA_QUERY,
      DEBUG_PAWN_QUERY,
      'getall SpringArmComponent TargetArmLength',
      DEBUG_HUD_QUERY,
    ])
    if (!hasDebugCamera(lines)) throw new Error('The debug camera did not start.')
    const pawn = findDebugPawn(lines)
    const booms = parseGetAll(lines, 'TargetArmLength').filter((row) => pawn && row.object.startsWith(`${pawn}.`))
    await this.query(serial, [
      ...this.buildDebugInfoCommands(lines),
      ...booms.flatMap(({ object }) => [
        `set ${object} TargetArmLength 0`,
        `set ${object} SocketOffset (X=0,Y=0,Z=0)`,
        `set ${object} TargetOffset (X=0,Y=0,Z=0)`,
      ]),
      move,
    ])
    this.boomlessPawn = pawn
  }

  /** Shows or hides the text the debug camera draws. The game's own HUD is separate and stays. */
  private buildDebugInfoCommands(lines: string[]): string[] {
    return parseGetAll(lines, 'bShowHUD')
      .map(({ object }) => `set ${object} bShowHUD ${this.debugInfoVisible ? 'True' : 'False'}`)
  }

  /** Runs commands aimed at the preview actor and fails if the engine rejected any of them. */
  private async call(serial: string, commands: string[], timeoutMs?: number): Promise<string[]> {
    const lines = await this.query(serial, commands, timeoutMs)
    if (lines.some((line) => line.includes(OBJECT_NOT_FOUND))) {
      throw new ActorLostError(ACTOR_LOST)
    }
    const failure = lines.find((line) => line.includes('Bad or missing property') || line.includes('(call failed)'))
    if (failure) throw new Error(failure)
    return lines
  }

  /** Sends commands between two markers and returns only the log lines printed in between. */
  private async query(serial: string, commands: ScriptStep[], timeoutMs = 8000): Promise<string[]> {
    this.markerId += 1
    const id = `${Date.now()}_${this.markerId}`
    const begin = `AssetPreviewBegin_${id}`
    const end = `AssetPreviewEnd_${id}`
    const since = await this.send(serial, [`getall ${begin} x`, ...commands, `getall ${end} x`])
    const deadline = Date.now() + timeoutMs
    do {
      const lines = await this.readLog(serial, since)
      const last = lines.findIndex((line) => line.includes(`Unrecognized class ${end}`))
      if (last >= 0) {
        const first = lines.findIndex((line) => line.includes(`Unrecognized class ${begin}`))
        return lines.slice(first + 1, last)
      }
      await wait(150)
    } while (Date.now() < deadline)
    throw new Error('No reply from the game. Check that a Development build is open on the device.')
  }

  private async send(serial: string, commands: ScriptStep[]): Promise<string> {
    const script = [
      "date +'%m-%d %H:%M:%S.000'",
      ...commands.map((command) => command === NEXT_FRAMES ? 'sleep 0.2' : `am broadcast -a android.intent.action.RUN -e cmd ${quoteShell(command)} >/dev/null`),
    ].join('; ')
    return shell(script, serial)
  }

  private async readLog(serial: string, since: string): Promise<string[]> {
    const output = await shell(`logcat -d -v raw -s UE:V -T ${quoteShell(since)}`, serial)
    return output.split(/\r?\n/)
  }
}

import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  createProfile,
  findProfile,
  getActiveProfile,
  migrateLegacyConfig,
  normalizeProfile,
  readProfileState,
} from '../services/profiles'
import { PROFILE_FIELDS, type EnvProfile, type ProfileState } from '../types/profile'

/** Electron-free access to ~/.ue_console_adb, shared by the app, CLI and MCP server. */

export function getHomeDir(): string {
  return process.env.UE_CONSOLE_ADB_HOME?.trim() || path.join(os.homedir(), '.ue_console_adb')
}

export function getConfigPath(): string {
  return path.join(getHomeDir(), 'app_config.json')
}

function sleepSync(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)
}

const LOCK_STALE_MS = 3_000
const LOCK_TIMEOUT_MS = 6_000
const heldLocks = new Set<string>()

/**
 * Runs a read-modify-write of `filePath` while no other process does the same.
 * The app, CLI and MCP server can all save at once; without this the last
 * writer would drop the others' changes. Nested calls are fine.
 */
export function withFileLock<T>(filePath: string, action: () => T): T {
  if (heldLocks.has(filePath)) return action()
  const lock = `${filePath}.lock`
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const deadline = Date.now() + LOCK_TIMEOUT_MS
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' })
      break
    } catch (error) {
      if (Date.now() > deadline) throw new Error(`Could not lock ${filePath}: ${(error as Error).message}`)
      try {
        // Left behind by a process that was killed while saving.
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.rmSync(lock, { force: true })
      } catch {
        // Released in the meantime.
      }
      sleepSync(10)
    }
  }
  heldLocks.add(filePath)
  try {
    return action()
  } finally {
    heldLocks.delete(filePath)
    fs.rmSync(lock, { force: true })
  }
}

export function writeFileAtomic(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temporary = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temporary, content, 'utf-8')
  // Windows refuses to replace a file another process has open, usually for a moment.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      fs.renameSync(temporary, filePath)
      return
    } catch {
      sleepSync(10)
    }
  }
  fs.copyFileSync(temporary, filePath)
  fs.unlinkSync(temporary)
}

export function readConfig(): Record<string, unknown> {
  const configPath = getConfigPath()
  if (!fs.existsSync(configPath)) return {}
  const raw = fs.readFileSync(configPath, 'utf-8')
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    // Handled below.
  }
  // Keep the unreadable file: the next save would otherwise erase every profile.
  fs.copyFileSync(configPath, `${configPath}.corrupt`)
  return {}
}

export function updateConfig(partial: Record<string, unknown>): void {
  withFileLock(getConfigPath(), () => {
    writeFileAtomic(getConfigPath(), JSON.stringify({ ...readConfig(), ...partial }, null, 2))
  })
}

export function loadProfileState(): ProfileState {
  return readProfileState(readConfig()) || withFileLock(getConfigPath(), migrateProfiles)
}

function migrateProfiles(): ProfileState {
  // Read again: another process may have migrated while this one waited.
  const config = readConfig()
  const existing = readProfileState(config)
  if (existing) return existing

  const migrated = migrateLegacyConfig(config, os.tmpdir())
  const configPath = getConfigPath()
  if (fs.existsSync(configPath)) {
    const backup = path.join(getHomeDir(), 'app_config.pre-profiles.json')
    if (!fs.existsSync(backup)) fs.copyFileSync(configPath, backup)
  }
  updateConfig({ ...migrated })
  return migrated
}

function saveProfileState(state: ProfileState): ProfileState {
  updateConfig({ ...state })
  return state
}

export function resolveProfile(idOrName?: string): EnvProfile {
  const state = loadProfileState()
  if (!idOrName?.trim()) return getActiveProfile(state)
  const profile = findProfile(state, idOrName)
  if (!profile) {
    throw new Error(`Unknown profile "${idOrName}". Available: ${state.profiles.map((item) => item.name).join(', ')}.`)
  }
  return profile
}

export function setActiveProfile(idOrName: string): ProfileState {
  return withFileLock(getConfigPath(), () => {
    const profile = resolveProfile(idOrName)
    return saveProfileState({ ...loadProfileState(), activeProfileId: profile.id })
  })
}

/**
 * Creates or updates a profile. Fields that are left out keep their current
 * value, or are derived from `workspaceRoot` for a new profile.
 */
export function saveProfile(input: Partial<EnvProfile>): { state: ProfileState; profile: EnvProfile } {
  return withFileLock(getConfigPath(), () => writeProfile(input))
}

function writeProfile(input: Partial<EnvProfile>): { state: ProfileState; profile: EnvProfile } {
  const state = loadProfileState()
  const existing = input.id ? state.profiles.find((profile) => profile.id === input.id) : undefined
  const name = (input.name ?? existing?.name ?? '').trim()
  if (!name) throw new Error('Profile name is required.')
  const base = existing || createProfile(input.id?.trim() || randomUUID(), name, input.workspaceRoot?.trim() || '', os.tmpdir())
  if (state.profiles.some((profile) => profile.id !== base.id && profile.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`A profile named "${name}" already exists.`)
  }
  const merged: Record<string, unknown> = { ...base, name }
  for (const field of PROFILE_FIELDS) {
    if (typeof input[field] === 'string') merged[field] = input[field]
  }
  const profile = normalizeProfile(merged)
  if (!profile) throw new Error('The profile is invalid.')
  const profiles = existing
    ? state.profiles.map((item) => item.id === profile.id ? profile : item)
    : [...state.profiles, profile]
  return { state: saveProfileState({ ...state, profiles }), profile }
}

export function deleteProfile(id: string): ProfileState {
  return withFileLock(getConfigPath(), () => removeProfile(id))
}

function removeProfile(id: string): ProfileState {
  const state = loadProfileState()
  const profiles = state.profiles.filter((profile) => profile.id !== id)
  if (profiles.length === state.profiles.length) throw new Error('The profile no longer exists.')
  if (profiles.length === 0) throw new Error('At least one profile is required.')
  return saveProfileState({
    profiles,
    activeProfileId: state.activeProfileId === id ? profiles[0].id : state.activeProfileId,
  })
}

/** Locates the project and editor below a workspace folder. */
export function detectWorkspace(workspaceRoot: string): Partial<EnvProfile> {
  const root = path.resolve(workspaceRoot.trim())
  if (!workspaceRoot.trim() || !fs.existsSync(root)) throw new Error(`Folder not found: ${workspaceRoot}`)

  const found: Partial<EnvProfile> = { workspaceRoot: root }
  const skipped = new Set(['content', 'intermediate', 'saved', 'node_modules', 'binaries', 'deriveddatacache', 'source', 'plugins', 'engine', 'samples', 'templates'])
  let level = [root]
  for (let depth = 0; depth < 4 && level.length > 0 && !found.projectPath; depth += 1) {
    const next: string[] = []
    for (const directory of level) {
      let entries: fs.Dirent[] = []
      try {
        entries = fs.readdirSync(directory, { withFileTypes: true })
      } catch {
        continue
      }
      const project = entries.find((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.uproject'))
      if (project && !found.projectPath) found.projectPath = path.join(directory, project.name)
      for (const entry of entries) {
        if (entry.isDirectory() && !entry.name.startsWith('.') && !skipped.has(entry.name.toLowerCase())) {
          next.push(path.join(directory, entry.name))
        }
      }
    }
    level = next
  }

  for (const engineRoot of [path.join(root, 'UnrealEngine'), root]) {
    const binaries = path.join(engineRoot, 'Engine', 'Binaries', 'Win64')
    const editor = path.join(binaries, 'UnrealEditor.exe')
    const commandLine = path.join(binaries, 'UnrealEditor-Cmd.exe')
    if (!found.editorExe && fs.existsSync(editor)) found.editorExe = editor
    if (!found.editorCommandLineExe && fs.existsSync(commandLine)) found.editorCommandLineExe = commandLine
  }
  return found
}

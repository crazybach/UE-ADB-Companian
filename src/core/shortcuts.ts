import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import type {
  CommandShortcut,
  CommandShortcutSaveInput,
  CommandShortcutStep,
} from '../types/command-shortcut'
import { getHomeDir } from './config-store'
import { getAppRoot, getSharedShortcutsDir } from './paths'

/** Command Palette 2 shortcut files, shared by the app, CLI and MCP server. */

export function getDataPath(): string {
  const packaged = path.join(getAppRoot(), 'resources', 'data')
  return fs.existsSync(packaged) ? packaged : path.join(getAppRoot(), 'src', 'data')
}

// Legacy per-user location, kept for migration and as a fallback when the
// app folder is read-only.
function getLegacyShortcutsPath(): string {
  return path.join(getHomeDir(), 'shortcuts')
}

export function getShortcutsPath(): string {
  // Shortcuts live under the app root (`config/shortcuts`) so the Command
  // Palette 2 button configs travel with the app folder and can be shared
  // with others by copying the folder or committing it to git.
  const shortcutsDir = getSharedShortcutsDir()
  const configDir = path.dirname(shortcutsDir)
  try {
    fs.mkdirSync(configDir, { recursive: true })
    fs.accessSync(configDir, fs.constants.W_OK)
    return shortcutsDir
  } catch {
    // Read-only app folder (e.g. installed under Program Files).
    return getLegacyShortcutsPath()
  }
}

function migrateLegacyShortcuts(shortcutsDir: string): void {
  const legacyDir = getLegacyShortcutsPath()
  if (shortcutsDir === legacyDir || !fs.existsSync(legacyDir)) return
  const hasShortcuts = fs.existsSync(shortcutsDir)
    && fs.readdirSync(shortcutsDir).some((name) => name.endsWith('.json'))
  if (hasShortcuts) return
  // First run with the shared location: carry over the user's existing
  // palette buttons (and seed markers) from the legacy home folder.
  fs.mkdirSync(shortcutsDir, { recursive: true })
  for (const entry of fs.readdirSync(legacyDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const destination = path.join(shortcutsDir, entry.name)
    if (!fs.existsSync(destination)) {
      fs.copyFileSync(path.join(legacyDir, entry.name), destination)
    }
  }
}

function seedBundledCommandShortcuts(shortcutsDir: string): void {
  const markerPath = path.join(shortcutsDir, '.palette-v1-imported')
  if (fs.existsSync(markerPath)) return

  const bundledDir = path.join(getDataPath(), 'shortcuts')
  if (!fs.existsSync(bundledDir)) return

  for (const entry of fs.readdirSync(bundledDir, { withFileTypes: true })) {
    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.json') continue
    const destination = path.join(shortcutsDir, entry.name)
    if (!fs.existsSync(destination)) {
      fs.copyFileSync(path.join(bundledDir, entry.name), destination)
    }
  }
  fs.writeFileSync(markerPath, new Date().toISOString(), 'utf-8')
}

function migratePaletteStateSwitches(shortcutsDir: string): void {
  const markerPath = path.join(shortcutsDir, '.palette-v2-state-switches')
  if (fs.existsSync(markerPath)) return

  const bundledDir = path.join(getDataPath(), 'shortcuts')
  if (!fs.existsSync(bundledDir)) return

  for (const entry of fs.readdirSync(bundledDir, { withFileTypes: true })) {
    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.json') continue
    const destination = path.join(shortcutsDir, entry.name)
    if (!fs.existsSync(destination)) continue
    try {
      const existing = JSON.parse(fs.readFileSync(destination, 'utf-8')) as Record<string, unknown>
      if (typeof existing.stateSwitch !== 'boolean') existing.stateSwitch = true
      if (typeof existing.defaultState !== 'boolean') existing.defaultState = true
      fs.writeFileSync(destination, JSON.stringify(existing, null, 2), 'utf-8')
    } catch {
      // Invalid files are handled by the normal shortcut loader.
    }
  }
  fs.writeFileSync(markerPath, new Date().toISOString(), 'utf-8')
}

function seedCurrentCommandShortcuts(shortcutsDir: string): void {
  const markerPath = path.join(shortcutsDir, '.palette-v3-current-defaults')
  if (fs.existsSync(markerPath)) return

  const bundledDir = path.join(getDataPath(), 'shortcuts')
  const currentDefaults = [
    '171322f0-1b76-4024-aa31-452f4907ff2b.json',
    '88dc847d-b3f7-4ab2-b879-1311fd4be405.json',
    '8c542ba1-a565-47a0-b1e2-4798c406dfff.json',
  ]
  if (!fs.existsSync(bundledDir)) return

  for (const filename of currentDefaults) {
    const source = path.join(bundledDir, filename)
    const destination = path.join(shortcutsDir, filename)
    if (fs.existsSync(source) && !fs.existsSync(destination)) {
      fs.copyFileSync(source, destination)
    }
  }
  fs.writeFileSync(markerPath, new Date().toISOString(), 'utf-8')
}

function normalizeShortcutStep(value: unknown): CommandShortcutStep | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const command = typeof candidate.command === 'string' ? candidate.command.trim() : ''
  if (!command) return null
  const waitSeconds = typeof candidate.waitSeconds === 'number' && Number.isFinite(candidate.waitSeconds)
    ? Math.max(0, candidate.waitSeconds)
    : 0
  return { command, waitSeconds }
}

function normalizeShortcut(value: unknown, expectedId?: string): CommandShortcut | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const id = expectedId ?? (typeof candidate.id === 'string' ? candidate.id : '')
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : ''
  const section = typeof candidate.section === 'string' ? candidate.section.trim() : ''
  const description = typeof candidate.description === 'string' ? candidate.description.trim() : ''
  const stateSwitch = candidate.stateSwitch === true
  const defaultState = stateSwitch && candidate.defaultState === true
  const rawCommands = Array.isArray(candidate.commands) ? candidate.commands : []
  const commands = rawCommands.map(normalizeShortcutStep).filter((step): step is CommandShortcutStep => Boolean(step))
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || !name || !section || !commands.length) return null
  return { id, name, section, description, stateSwitch, defaultState, commands }
}

export function listCommandShortcuts(): CommandShortcut[] {
  const shortcutsDir = getShortcutsPath()
  fs.mkdirSync(shortcutsDir, { recursive: true })
  migrateLegacyShortcuts(shortcutsDir)
  seedBundledCommandShortcuts(shortcutsDir)
  migratePaletteStateSwitches(shortcutsDir)
  seedCurrentCommandShortcuts(shortcutsDir)
  const shortcuts: CommandShortcut[] = []

  for (const entry of fs.readdirSync(shortcutsDir, { withFileTypes: true })) {
    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.json') continue
    const id = path.basename(entry.name, '.json')
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) continue
    try {
      const shortcut = normalizeShortcut(
        JSON.parse(fs.readFileSync(path.join(shortcutsDir, entry.name), 'utf-8')),
        id,
      )
      if (shortcut) shortcuts.push(shortcut)
    } catch {
      // Ignore malformed shortcut files and continue loading the remaining files.
    }
  }

  return shortcuts.sort((left, right) => (
    left.section.localeCompare(right.section) || left.name.localeCompare(right.name)
  ))
}

export function saveCommandShortcut(input: CommandShortcutSaveInput): CommandShortcut {
  const id = input.id || randomUUID()
  const shortcut = normalizeShortcut({ ...input, id })
  if (!shortcut) throw new Error('Shortcut name, section, and at least one command are required.')
  const shortcutsDir = getShortcutsPath()
  fs.mkdirSync(shortcutsDir, { recursive: true })
  fs.writeFileSync(
    path.join(shortcutsDir, `${shortcut.id}.json`),
    JSON.stringify(shortcut, null, 2),
    'utf-8',
  )
  return shortcut
}

export function deleteCommandShortcut(id: string): void {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid shortcut ID.')
  const shortcutPath = path.join(getShortcutsPath(), `${id}.json`)
  if (fs.existsSync(shortcutPath)) fs.unlinkSync(shortcutPath)
}

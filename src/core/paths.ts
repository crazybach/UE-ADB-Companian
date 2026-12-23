import fs from 'fs'
import path from 'path'

/**
 * Locates files relative to the built bundle. Rollup may place shared code in
 * out/main/chunks, so the folder of the running module is not always out/main.
 */
export function getMainDir(): string {
  return path.basename(__dirname) === 'chunks' ? path.dirname(__dirname) : __dirname
}

export function getCliPath(): string {
  return path.join(getMainDir(), 'cli.js')
}

function isPackaged(): boolean {
  return getMainDir().split(path.sep).includes('app.asar')
}

/** Project root in development, the folder of the EXE when packaged. */
export function getAppRoot(): string {
  return isPackaged() ? path.dirname(process.execPath) : path.resolve(getMainDir(), '..', '..')
}

function getResourcesRoot(): string {
  return isPackaged() ? path.join(getAppRoot(), 'resources') : getAppRoot()
}

export function getBundledScriptsDir(): string {
  return path.join(getResourcesRoot(), 'autotestscripts')
}

export function getSkillsDir(): string {
  return isPackaged() ? path.join(getResourcesRoot(), 'skills') : path.join(getAppRoot(), '.claude', 'skills')
}

export function getSkillDir(): string {
  return path.join(getSkillsDir(), 'remote-auto-test')
}

export function getSharedShortcutsDir(): string {
  return path.join(getAppRoot(), 'config', 'shortcuts')
}

export function formatTimestampForFilename(date = new Date()): string {
  const pad = (value: number) => value.toString().padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

export function ensureDir(directory: string): string {
  fs.mkdirSync(directory, { recursive: true })
  return directory
}

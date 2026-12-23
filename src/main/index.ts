import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, net, shell, type OpenDialogOptions } from 'electron'
import { execFile } from 'child_process'
import path from 'path'
import fs from 'fs'
import { AssetPreviewService, getAssetPreviewDir, loadPreviewAssets, loadPreviewSettings } from '../core/asset-preview'
import {
  deleteProfile,
  detectWorkspace,
  getConfigPath,
  loadProfileState,
  readConfig,
  resolveProfile,
  saveProfile,
  setActiveProfile,
  updateConfig,
} from '../core/config-store'
import {
  captureMemreport,
  createPullDestination,
  pullFolder,
  pushCommandLineFile,
  resolveCommandLinePath,
  writeCommandLineFile,
  writeCotfLauncher,
  type CotfServerOptions,
} from '../core/operations'
import { formatTimestampForFilename, getBundledScriptsDir, getCliPath, getSkillDir } from '../core/paths'
import { deleteSchedule, ensureRunner, listSchedules, readHistory, saveSchedule } from '../core/scheduler'
import { deleteCommandShortcut, listCommandShortcuts, saveCommandShortcut } from '../core/shortcuts'
import type { AssetPreviewAction, AssetPreviewConfigResult } from '../types/asset-preview'
import type { EnvProfile, ProfilePicker } from '../types/profile'
import type { ScheduleSaveInput } from '../types/schedule'
import { isToolWindowKey, TOOL_WINDOWS, type ToolWindowKey } from '../types/tool-windows'
import { AdbManager } from './services/adb-manager'
import { DeviceMonitor, type DeviceInfo } from './services/device-monitor'
import { parseAutoTestCsv, type AutoTestRow } from '../services/auto-test'
import { parsePsoDumpCsv, parsePsoDumpLog, serializePsoDumpCsv, translatePipelineCsv, type PsoDumpMode, type PsoDumpReport } from '../services/pso-dump'
import { parseTextureMemoryReport, type TextureMemoryReport } from '../services/texture-memory'
import {
  OBJECT_MEMORY_DEFINITIONS,
  parseObjectMemoryReport,
  type ObjectMemoryKind,
  type ObjectMemoryReport,
} from '../services/object-memory'
import type { CommandShortcutSaveInput } from '../types/command-shortcut'

let mainWindow: BrowserWindow | null = null
const toolWindows = new Map<ToolWindowKey, BrowserWindow>()

const assetPreview = new AssetPreviewService()
let adbManager: AdbManager
let deviceMonitor: DeviceMonitor

type ConnectionState = 'disconnected' | 'connecting' | 'connected'
let connectionStatus: ConnectionState = 'disconnected'
let connectedDevice: string | null = null
let availableDevices: DeviceInfo[] = []
let preferredDevice: string | null = null

interface CotfLaunchResult {
  success: boolean
  error?: string
  data?: {
    abslogPath: string
    command: string
    launcherPath: string
  }
}

interface PullLogsConfig {
  androidSavedPath: string
  destinationDir: string
}

interface PullLogsResult {
  success: boolean
  error?: string
  data?: {
    destinationPath: string
    command: string
    stdout: string
    stderr: string
    explorerError?: string
  }
}

interface AdvancedLaunchInjectResult {
  success: boolean
  error?: string
  data?: {
    localPath: string
    remotePath: string
    command: string
    stdout: string
    stderr: string
    openError?: string
  }
}

interface AutoTestOpenCsvResult {
  canceled?: boolean
  path?: string
  rows?: AutoTestRow[]
  error?: string
}

interface TextureMemoryResult {
  canceled?: boolean
  success?: boolean
  path?: string
  remotePath?: string
  report?: TextureMemoryReport
  error?: string
}


interface ObjectMemoryResult {
  canceled?: boolean
  success?: boolean
  path?: string
  remotePath?: string
  report?: ObjectMemoryReport
  error?: string
}

const isDev = process.env.NODE_ENV === 'development'

function getPreloadPath(): string {
  return path.join(__dirname, '..', 'preload', 'index.js')
}

function getRendererUrl(hash: string = ''): string {
  if (isDev) {
    const rendererUrl = process.env.ELECTRON_RENDERER_URL || 'http://127.0.0.1:5173'
    return `${rendererUrl}/#${hash}`
  }
  return `file://${path.join(__dirname, '..', 'renderer', 'index.html')}#${hash}`
}

function getDataPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'data')
  }
  return path.join(__dirname, '..', '..', 'src', 'data')
}

function readPreferredDevice(): string | null {
  const { selectedDevice } = readConfig()
  return typeof selectedDevice === 'string' && selectedDevice.trim() ? selectedDevice.trim() : null
}

async function loadWithRetry(win: BrowserWindow, url: string, retries = 10, delay = 500): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      await win.loadURL(url)
      return
    } catch {
      if (i < retries - 1) {
        await new Promise((r) => setTimeout(r, delay))
      }
    }
  }
  // Last attempt — let it throw if it fails
  await win.loadURL(url)
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, payload)
}

function broadcastStatus(): void {
  broadcast('adb:connection-status', {
    status: connectionStatus,
    device: connectedDevice,
    devices: availableDevices.map((device) => ({ ...device })),
  })
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: 'UE Console ADB Tool',
    backgroundColor: '#1e1f22',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.setMenuBarVisibility(false)
  loadWithRetry(mainWindow, getRendererUrl())

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function openToolWindow(key: ToolWindowKey): void {
  const existing = toolWindows.get(key)
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.focus()
    return
  }
  const { title, route, width, height } = TOOL_WINDOWS[key]
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 560,
    minHeight: 420,
    title,
    backgroundColor: '#1e1f22',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  win.setMenuBarVisibility(false)
  toolWindows.set(key, win)
  win.on('closed', () => {
    if (toolWindows.get(key) === win) toolWindows.delete(key)
  })
  loadWithRetry(win, getRendererUrl(route))
}

/** Shows a file dialog attached to the tool that asked for it. */
async function chooseFile(
  key: ToolWindowKey,
  options: OpenDialogOptions,
): Promise<{ canceled: boolean; path?: string }> {
  const parent = toolWindows.get(key) || mainWindow
  const result = parent && !parent.isDestroyed()
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  return result.canceled || result.filePaths.length === 0
    ? { canceled: true }
    : { canceled: false, path: result.filePaths[0] }
}

function existingPath(...candidates: string[]): string | undefined {
  return candidates.find((candidate) => candidate && fs.existsSync(candidate))
}

function quoteCmdArg(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

function execFileWithOutput(
  file: string,
  args: string[],
  options: { maxBuffer?: number } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      if (error) {
        const err = error as Error & { stdout?: string; stderr?: string }
        err.stdout = stdout
        err.stderr = stderr
        reject(err)
        return
      }

      resolve({ stdout, stderr })
    })
  })
}

function formatSelectedAdbCommand(args: string[], deviceSerial = connectedDevice): string {
  const target = deviceSerial ? ['-s', quoteCmdArg(deviceSerial)] : []
  return ['adb', ...target, ...args.map(quoteCmdArg)].join(' ')
}

async function pullLogs(config: PullLogsConfig): Promise<PullLogsResult> {
  const androidSavedPath = config.androidSavedPath.trim()
  const destinationDir = config.destinationDir.trim() || './'

  if (!androidSavedPath) {
    return { success: false, error: 'Android Saved path is required.' }
  }

  let destinationPath: string
  try {
    destinationPath = createPullDestination(destinationDir)
  } catch (error) {
    return {
      success: false,
      error: `Failed to create destination folder: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  const command = formatSelectedAdbCommand(['pull', androidSavedPath, destinationPath])

  try {
    const { stdout, stderr } = await pullFolder(androidSavedPath, destinationPath, connectedDevice)
    const explorerError = await shell.openPath(destinationPath)
    return {
      success: true,
      data: { destinationPath, command, stdout, stderr, explorerError: explorerError || undefined },
    }
  } catch (error) {
    const err = error as Error & { stdout?: string; stderr?: string }
    return {
      success: false,
      error: err.message,
      data: { destinationPath, command, stdout: err.stdout?.trim() || '', stderr: err.stderr?.trim() || '' },
    }
  }
}

async function injectAdvancedLaunchCommandLine(
  content: string,
  injectPath: string,
): Promise<AdvancedLaunchInjectResult> {
  const deviceSerial = connectedDevice
  let localPath: string
  let remotePath: string
  try {
    remotePath = resolveCommandLinePath(injectPath).remotePath
    localPath = writeCommandLineFile(content)
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }

  const data = {
    localPath,
    remotePath,
    command: formatSelectedAdbCommand(['push', localPath, remotePath], deviceSerial),
    stdout: '',
    stderr: '',
  }
  let pushError = ''
  try {
    const result = await pushCommandLineFile(localPath, injectPath, deviceSerial)
    data.stdout = result.stdout
    data.stderr = result.stderr
  } catch (error) {
    pushError = error instanceof Error ? error.message : String(error)
  }

  const openError = await shell.openPath(localPath)
  return {
    success: !pushError,
    error: pushError || undefined,
    data: { ...data, openError: openError || undefined },
  }
}

const PICKER_FILTERS: Record<Exclude<ProfilePicker, 'directory'>, { name: string; extensions: string[] }> = {
  exe: { name: 'Executables', extensions: ['exe'] },
  uproject: { name: 'Unreal Project', extensions: ['uproject'] },
  upipelinecache: { name: 'Pipeline Cache', extensions: ['upipelinecache'] },
  shk: { name: 'Stable Shader Key', extensions: ['shk'] },
}

async function selectProfilePath(
  key: ToolWindowKey,
  picker: ProfilePicker,
  currentPath: string,
): Promise<{ canceled: boolean; path?: string }> {
  const defaultPath = existingPath(currentPath, currentPath && path.dirname(currentPath))
  if (picker === 'directory') {
    return chooseFile(key, { title: 'Choose Folder', defaultPath, properties: ['openDirectory'] })
  }
  const filter = PICKER_FILTERS[picker]
  return chooseFile(key, {
    title: `Choose ${filter.name}`,
    defaultPath,
    filters: [filter, { name: 'All Files', extensions: ['*'] }],
    properties: ['openFile'],
  })
}

interface PsoDumpConfig {
  editorCommandLineExe: string
  projectPath: string
  mode: PsoDumpMode
  pipelineCacheFile: string
  stableKeyFile: string
}

interface PsoDumpResult {
  success: boolean
  logPath?: string
  csvPath?: string
  report?: PsoDumpReport
  error?: string
}

function normalizePsoDumpConfig(value: Record<string, unknown>): PsoDumpConfig {
  const profile = resolveProfile()
  const text = (raw: unknown, fallback: string) => typeof raw === 'string' && raw.trim() ? raw.trim() : fallback
  return {
    editorCommandLineExe: text(value.editorCommandLineExe, profile.editorCommandLineExe),
    projectPath: text(value.projectPath, profile.projectPath),
    mode: value.mode === 'stable-key' || value.useStableKeyFile === true ? 'stable-key' : 'pipeline-cache',
    pipelineCacheFile: typeof value.pipelineCacheFile === 'string' ? value.pipelineCacheFile.trim() : '',
    stableKeyFile: typeof value.stableKeyFile === 'string' ? value.stableKeyFile.trim() : '',
  }
}

function getPsoDumpOutputPaths(config: PsoDumpConfig): { logPath: string; csvPath: string } {
  const inputPath = config.mode === 'stable-key' ? config.stableKeyFile : config.pipelineCacheFile
  const parsed = path.parse(inputPath)
  const base = path.join(parsed.dir, `${parsed.name}_pso_dump_${formatTimestampForFilename()}`)
  return { logPath: `${base}.log`, csvPath: `${base}.csv` }
}

async function runPsoDump(rawConfig: Record<string, unknown>): Promise<PsoDumpResult> {
  const config = normalizePsoDumpConfig(rawConfig)
  if (!config.editorCommandLineExe || !fs.existsSync(config.editorCommandLineExe)) return { success: false, error: 'Enter a valid editor command line EXE, or set it in the active profile.' }
  if (!config.projectPath || !fs.existsSync(config.projectPath)) return { success: false, error: 'Enter a valid .uproject path, or set it in the active profile.' }

  const stableMode = config.mode === 'stable-key'
  const inputPath = stableMode ? config.stableKeyFile : config.pipelineCacheFile
  if (!inputPath || !fs.existsSync(inputPath)) return { success: false, error: stableMode ? 'Choose a valid .shk stable key file.' : 'Choose a valid .upipelinecache file.' }
  const args = [config.projectPath, '-run=ShaderPipelineCacheTools', 'dump', inputPath]
  const { logPath, csvPath } = getPsoDumpOutputPaths(config)

  try {
    const { stdout, stderr } = await execFileWithOutput(config.editorCommandLineExe, args, { maxBuffer: 500 * 1024 * 1024 })
    const combined = [stdout, stderr].filter(Boolean).join('\r\n')
    const report = parsePsoDumpLog(combined, config.mode)
    fs.writeFileSync(logPath, combined, 'utf-8')
    fs.writeFileSync(csvPath, serializePsoDumpCsv(report), 'utf-8')
    return { success: true, logPath, csvPath, report }
  } catch (error) {
    const err = error as Error & { stdout?: string; stderr?: string }
    const combined = [err.stdout || '', err.stderr || '', err.message].filter(Boolean).join('\r\n')
    try { fs.writeFileSync(logPath, combined, 'utf-8') } catch { /* Preserve the execution error below. */ }
    return { success: false, logPath, error: err.stderr?.trim() || err.message }
  }
}

interface PsoCsvResult {
  canceled?: boolean
  success?: boolean
  path?: string
  stableCsvPath?: string
  report?: PsoDumpReport
  resolvedReferences?: number
  totalReferences?: number
  error?: string
}

function choosePsoCsv(title: string): Promise<{ canceled: boolean; path?: string }> {
  return chooseFile('pso-dump', {
    title,
    filters: [{ name: 'PSO Dump CSV', extensions: ['csv'] }, { name: 'All Files', extensions: ['*'] }],
    properties: ['openFile'],
  })
}

async function loadPsoCsv(): Promise<PsoCsvResult> {
  const selection = await choosePsoCsv('Load PSO Dump CSV')
  if (selection.canceled || !selection.path) return { canceled: true }
  try {
    const report = parsePsoDumpCsv(fs.readFileSync(selection.path, 'utf-8'))
    return { success: true, path: selection.path, report }
  } catch (error) {
    return { success: false, path: selection.path, error: error instanceof Error ? error.message : 'Failed to load PSO CSV.' }
  }
}

async function translatePsoCsv(pipelineCsvPath: string): Promise<PsoCsvResult> {
  if (!pipelineCsvPath || !fs.existsSync(pipelineCsvPath)) return { success: false, error: 'Load or generate a pipeline-cache CSV first.' }
  const selection = await choosePsoCsv('Choose Stable Key Dump CSV')
  if (selection.canceled || !selection.path) return { canceled: true }
  try {
    const translation = translatePipelineCsv(
      fs.readFileSync(pipelineCsvPath, 'utf-8'),
      fs.readFileSync(selection.path, 'utf-8'),
    )
    const parsed = path.parse(pipelineCsvPath)
    const outputPath = path.join(parsed.dir, `${parsed.name}_translated_${formatTimestampForFilename()}.csv`)
    fs.writeFileSync(outputPath, serializePsoDumpCsv(translation.report), 'utf-8')
    return {
      success: true,
      path: outputPath,
      stableCsvPath: selection.path,
      report: translation.report,
      resolvedReferences: translation.resolvedReferences,
      totalReferences: translation.totalReferences,
    }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Failed to translate pipeline shaders.' }
  }
}
async function openPsoAsset(assetPath: string): Promise<{ success: boolean; error?: string }> {
  if (!assetPath.startsWith('/Game/')) return { success: false, error: 'Only /Game asset paths can be opened in the first iteration.' }
  const { projectPath } = resolveProfile()
  if (!projectPath) return { success: false, error: 'Project path is not configured.' }
  const lastSlash = assetPath.lastIndexOf('/')
  const objectSeparator = assetPath.indexOf('.', lastSlash)
  const relativeAsset = assetPath.slice('/Game/'.length, objectSeparator >= 0 ? objectSeparator : undefined)
  const contentPath = path.join(path.dirname(projectPath), 'Content', ...relativeAsset.split('/'))
  const assetFile = ['.uasset', '.umap'].map((extension) => `${contentPath}${extension}`).find((candidate) => fs.existsSync(candidate))
  if (!assetFile) return { success: false, error: `Asset file was not found for ${assetPath}.` }
  const openError = await shell.openPath(assetFile)
  return openError ? { success: false, error: openError } : { success: true }
}

interface RemoteCommandResult {
  success: boolean
  url?: string
  curlCommand?: string
  statusCode?: number
  response?: string
  error?: string
}

async function sendRemoteCommand(
  rawHost: string,
  rawPort: string,
  rawCommand: string,
): Promise<RemoteCommandResult> {
  const host = rawHost.trim().replace(/^\[|\]$/g, '')
  const port = rawPort.trim()
  const command = rawCommand.trim()

  if (!host || /[\s/?#@\\]/.test(host)) {
    return { success: false, error: 'Enter a valid device IP address or host name.' }
  }
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    return { success: false, error: 'Port must be a number from 1 to 65535.' }
  }
  if (!command) return { success: false, error: 'Enter a command.' }

  const urlHost = host.includes(':') ? `[${host}]` : host
  const url = `http://${urlHost}:${port}/exec?c=${encodeURIComponent(command)}`
  const curlCommand = `curl "${url}"`

  try {
    const response = await net.fetch(url, { signal: AbortSignal.timeout(15_000) })
    const responseBody = await response.text()
    return {
      success: response.ok,
      url,
      curlCommand,
      statusCode: response.status,
      response: responseBody,
      error: response.ok ? undefined : `HTTP ${response.status} ${response.statusText}`.trim(),
    }
  } catch (error) {
    return {
      success: false,
      url,
      curlCommand,
      error: error instanceof Error ? error.message : 'Failed to send the remote command.',
    }
  }
}

interface NiagaraAssetResult {
  canceled: boolean
  path?: string
  systemPath?: string
  error?: string
}

function readNiagaraLastAssetDirectory(): string {
  const saved = readConfig().niagaraDebugger as { lastAssetDirectory?: unknown } | undefined
  const directory = saved?.lastAssetDirectory
  return typeof directory === 'string' && fs.existsSync(directory) ? directory : ''
}

async function selectNiagaraAsset(): Promise<NiagaraAssetResult> {
  const { projectPath } = resolveProfile()
  if (!projectPath || !fs.existsSync(projectPath)) {
    return {
      canceled: false,
      error: 'Set a valid .uproject path in the active profile (Settings) before choosing an asset.',
    }
  }
  const contentRoot = path.join(path.dirname(projectPath), 'Content')
  if (!fs.existsSync(contentRoot)) {
    return { canceled: false, error: `Project Content directory was not found: ${contentRoot}` }
  }
  const lastAssetDirectory = readNiagaraLastAssetDirectory()
  const lastDirectoryRelative = lastAssetDirectory ? path.relative(contentRoot, lastAssetDirectory) : ''
  const lastDirectoryInProject = lastAssetDirectory
    && !path.isAbsolute(lastDirectoryRelative)
    && lastDirectoryRelative !== '..'
    && !lastDirectoryRelative.startsWith(`..${path.sep}`)
  const result = await chooseFile('niagara-debugger', {
    title: 'Choose Niagara System Asset',
    defaultPath: lastDirectoryInProject ? lastAssetDirectory : contentRoot,
    filters: [
      { name: 'Unreal Assets', extensions: ['uasset'] },
      { name: 'All Files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  })
  if (result.canceled || !result.path) return { canceled: true }

  const assetPath = result.path
  if (path.extname(assetPath).toLowerCase() !== '.uasset') {
    return { canceled: false, path: assetPath, error: 'Choose a .uasset file.' }
  }
  const relativePath = path.relative(contentRoot, assetPath)
  if (path.isAbsolute(relativePath) || relativePath === '..' || relativePath.startsWith(`..${path.sep}`)) {
    return {
      canceled: false,
      path: assetPath,
      error: `The selected asset must be inside ${contentRoot}.`,
    }
  }
  updateConfig({ niagaraDebugger: { lastAssetDirectory: path.dirname(assetPath) } })

  const relativeWithoutExtension = relativePath.slice(0, -path.extname(relativePath).length)
  const packagePath = relativeWithoutExtension.split(path.sep).join('/')
  const assetName = path.basename(relativeWithoutExtension)
  return {
    canceled: false,
    path: assetPath,
    systemPath: `/Game/${packagePath}.${assetName}`,
  }
}

async function openAutoTestCsv(scriptsDir: string): Promise<AutoTestOpenCsvResult> {
  const result = await chooseFile('auto-test', {
    title: 'Open Auto Test CSV',
    defaultPath: existingPath(scriptsDir, resolveProfile().scriptsDir, getBundledScriptsDir()),
    filters: [
      { name: 'CSV Files', extensions: ['csv'] },
      { name: 'All Files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  })
  if (result.canceled || !result.path) return { canceled: true, rows: [] }
  const filePath = result.path

  try {
    const csvText = fs.readFileSync(filePath, 'utf-8')
    return {
      canceled: false,
      path: filePath,
      rows: parseAutoTestCsv(csvText),
    }
  } catch (error) {
    return {
      canceled: false,
      path: filePath,
      rows: [],
      error: error instanceof Error ? error.message : 'Failed to read CSV file.',
    }
  }
}

function parseMemreportFile(filePath: string): TextureMemoryResult {
  try {
    const content = fs.readFileSync(filePath, 'utf-8')
    return {
      success: true,
      path: filePath,
      report: parseTextureMemoryReport(content),
    }
  } catch (error) {
    return {
      success: false,
      path: filePath,
      error: error instanceof Error ? error.message : 'Failed to read memreport file.',
    }
  }
}

function chooseMemreport(key: ToolWindowKey, title: string): Promise<{ canceled: boolean; path?: string }> {
  return chooseFile(key, {
    title,
    filters: [
      { name: 'Unreal Memory Reports', extensions: ['memreport'] },
      { name: 'Text Files', extensions: ['txt', 'log'] },
      { name: 'All Files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  })
}

async function openTextureMemreport(): Promise<TextureMemoryResult> {
  const result = await chooseMemreport('texture-memory', 'Open Unreal Memory Report')
  return result.path ? parseMemreportFile(result.path) : { canceled: true }
}

function getMemreportDir(): string {
  return path.join(app.getPath('userData'), 'MemReports')
}

async function captureTextureMemreport(): Promise<TextureMemoryResult> {
  try {
    const { localPath, remotePath } = await captureMemreport(getMemreportDir(), connectedDevice)
    return { ...parseMemreportFile(localPath), remotePath }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function isObjectMemoryKind(value: string): value is ObjectMemoryKind {
  return Object.prototype.hasOwnProperty.call(OBJECT_MEMORY_DEFINITIONS, value)
}

function parseObjectMemreportFile(filePath: string, kind: ObjectMemoryKind): ObjectMemoryResult {
  try {
    const content = fs.readFileSync(filePath, 'utf-8')
    return {
      success: true,
      path: filePath,
      report: parseObjectMemoryReport(content, kind),
    }
  } catch (error) {
    return {
      success: false,
      path: filePath,
      error: error instanceof Error ? error.message : 'Failed to read memreport file.',
    }
  }
}

async function openObjectMemreport(kind: ObjectMemoryKind): Promise<ObjectMemoryResult> {
  const result = await chooseMemreport(`${kind}-memory`, `Open ${OBJECT_MEMORY_DEFINITIONS[kind].label} Memory Report`)
  return result.path ? parseObjectMemreportFile(result.path, kind) : { canceled: true }
}

async function captureObjectMemreport(kind: ObjectMemoryKind): Promise<ObjectMemoryResult> {
  try {
    const { localPath, remotePath } = await captureMemreport(getMemreportDir(), connectedDevice, kind)
    return { ...parseObjectMemreportFile(localPath, kind), remotePath }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function launchCotfServer(config: CotfServerOptions): Promise<CotfLaunchResult> {
  try {
    const launch = writeCotfLauncher(config)
    const openError = await shell.openPath(launch.launcherPath)
    return openError
      ? { success: false, error: `Failed to open COTF launcher: ${openError}` }
      : { success: true, data: launch }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
}

// ── Connection Management ─────────────────────────────────

function activateDevice(deviceSerial: string, persistSelection: boolean): void {
  const device = availableDevices.find((candidate) => (
    candidate.serial === deviceSerial && candidate.state === 'device'
  ))
  if (!device) return
  if (connectedDevice === deviceSerial && connectionStatus === 'connected') {
    broadcastStatus()
    return
  }

  if (adbManager.isRunning()) adbManager.stopLogcat()
  connectionStatus = 'connecting'
  connectedDevice = deviceSerial
  adbManager.setDeviceSerial(deviceSerial)
  if (persistSelection) {
    preferredDevice = deviceSerial
    try {
      updateConfig({ selectedDevice: deviceSerial })
    } catch {
      // Device switching remains usable if config persistence is unavailable.
    }
  }
  broadcastStatus()
  adbManager.startLogcat()
}

function handleDevicesChanged(devices: DeviceInfo[]): void {
  const devicesChanged = devices.length !== availableDevices.length
    || devices.some((device, index) => (
      device.serial !== availableDevices[index]?.serial
      || device.state !== availableDevices[index]?.state
    ))
  availableDevices = devices
  const selectedStillUsable = connectedDevice
    ? devices.some((device) => device.serial === connectedDevice && device.state === 'device')
    : false

  if (selectedStillUsable) {
    if (devicesChanged) broadcastStatus()
    return
  }

  const wasDisconnected = connectionStatus === 'disconnected' && connectedDevice === null
  if (adbManager.isRunning()) adbManager.stopLogcat()
  connectedDevice = null
  adbManager.setDeviceSerial(null)
  connectionStatus = 'disconnected'

  const usableDevices = devices.filter((device) => device.state === 'device')
  const preferred = preferredDevice
    ? usableDevices.find((device) => device.serial === preferredDevice)
    : undefined
  const nextDevice = preferred || usableDevices[0]
  if (nextDevice) activateDevice(nextDevice.serial, false)
  else if (devicesChanged || !wasDisconnected) broadcastStatus()
}

function doConnect(): { success: boolean; status: string; device?: string } {
  if (connectionStatus === 'connected') {
    return { success: true, status: 'connected', device: connectedDevice || undefined }
  }

  const usableDevices = availableDevices.filter((device) => device.state === 'device')
  if (usableDevices.length === 0) {
    return { success: false, status: 'disconnected' }
  }

  const preferred = preferredDevice
    ? usableDevices.find((device) => device.serial === preferredDevice)
    : undefined
  activateDevice((preferred || usableDevices[0]).serial, false)
  return { success: true, status: connectionStatus, device: connectedDevice || undefined }
}

// ── IPC Handlers ──────────────────────────────────────────

function setupIpcHandlers(): void {
  const screenshotDir = path.join(app.getPath('userData'), 'ScreenShots')
  fs.mkdirSync(screenshotDir, { recursive: true })
  adbManager = new AdbManager(screenshotDir)

  // ── Connection ──

  ipcMain.handle('adb:connect', async () => {
    return doConnect()
  })

  ipcMain.handle('adb:get-status', async () => {
    return { status: connectionStatus, device: connectedDevice, devices: availableDevices }
  })

  ipcMain.handle('adb:select-device', async (_event, serial: string) => {
    const selected = availableDevices.find((device) => device.serial === serial)
    if (!selected) {
      return { success: false, error: 'The selected device is no longer available.' }
    }
    if (selected.state !== 'device') {
      return { success: false, error: `Device is ${selected.state}.` }
    }
    activateDevice(serial, true)
    return { success: true, status: connectionStatus, device: connectedDevice }
  })

  // ── ADB Commands ──

  ipcMain.handle('adb:send-command', async (
    _event,
    cmd: string,
    deviceSerial?: string | null,
  ) => {
    return adbManager.sendCommand(
      cmd,
      deviceSerial === undefined ? connectedDevice : deviceSerial,
    )
  })

  ipcMain.handle('adb:list-packages', async () => {
    return adbManager.listThirdPartyPackages()
  })

  ipcMain.handle('adb:list-activities', async (_event, pkg: string) => {
    return adbManager.listPackageActivities(pkg)
  })

  ipcMain.handle('adb:launch-activity', async (_event, activity: string, params: string) => {
    return adbManager.launchActivity(activity, params)
  })

  ipcMain.handle('advanced-launch:inject-command-line', async (
    _event,
    content: string,
    injectPath: string,
  ) => {
    return injectAdvancedLaunchCommandLine(content, injectPath)
  })

  ipcMain.handle('adb:capture-screenshot', async () => {
    return adbManager.captureScreenshot()
  })

  ipcMain.handle('adb:list-screenshots', async () => {
    return adbManager.listScreenshots()
  })

  ipcMain.handle('adb:get-screenshot-data-url', async (_event, screenshotPath: string) => {
    return adbManager.getScreenshotDataUrl(screenshotPath)
  })

  ipcMain.handle('adb:get-screenshot-path', async () => {
    return adbManager.getScreenshotDir()
  })

  ipcMain.handle('adb:get-data-path', async () => {
    return getDataPath()
  })

  ipcMain.handle('cotf:launch-server', async (_event, config: CotfServerOptions) => {
    return launchCotfServer(config)
  })

  ipcMain.handle('logs:pull', async (_event, config: PullLogsConfig) => {
    return pullLogs(config)
  })

  ipcMain.handle('autotest:open-csv', async (_event, scriptsDir?: string) => {
    return openAutoTestCsv(scriptsDir || '')
  })

  ipcMain.handle('autotest:run-command', async (
    _event,
    command: string,
    deviceSerial?: string | null,
  ) => {
    if (!command.trim()) {
      return {
        success: false,
        error: 'Empty command',
        stdout: '',
        stderr: '',
      }
    }

    const result = await adbManager.sendCommand(
      command,
      deviceSerial === undefined ? connectedDevice : deviceSerial,
    )
    return {
      success: result.success,
      error: result.error || '',
      stdout: '',
      stderr: result.error || '',
    }
  })

  ipcMain.handle('texture-memory:open-report', async () => {
    return openTextureMemreport()
  })

  ipcMain.handle('texture-memory:capture', async () => {
    return captureTextureMemreport()
  })
  ipcMain.handle('object-memory:open-report', async (_event, kind: string) => {
    if (!isObjectMemoryKind(kind)) {
      return { success: false, error: 'Unsupported object memory analysis type.' }
    }
    return openObjectMemreport(kind)
  })

  ipcMain.handle('object-memory:capture', async (_event, kind: string) => {
    if (!isObjectMemoryKind(kind)) {
      return { success: false, error: 'Unsupported object memory analysis type.' }
    }
    return captureObjectMemreport(kind)
  })
  // ── Config ──

  ipcMain.handle('config:load', async () => readConfig())

  ipcMain.handle('config:save', async (_event, partialConfig: Record<string, unknown>) => {
    updateConfig(partialConfig)
  })

  // ── Profiles ──

  /** Runs a profile change and tells every open tool to refresh its fields. */
  const changeProfiles = <T extends object>(change: () => T): ({ success: true } & T) | { success: false; error: string } => {
    try {
      const result = change()
      broadcast('profiles:changed', loadProfileState())
      return { success: true, ...result }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  ipcMain.handle('profiles:load', async () => loadProfileState())
  ipcMain.handle('profiles:save', async (_event, profile: Partial<EnvProfile>) => (
    changeProfiles(() => ({ profile: saveProfile(profile).profile }))
  ))
  ipcMain.handle('profiles:delete', async (_event, id: string) => (
    changeProfiles(() => {
      deleteProfile(id)
      return {}
    })
  ))
  ipcMain.handle('profiles:activate', async (_event, id: string) => (
    changeProfiles(() => {
      setActiveProfile(id)
      return {}
    })
  ))
  ipcMain.handle('profiles:detect', async (_event, workspaceRoot: string) => {
    try {
      return { success: true, fields: detectWorkspace(workspaceRoot) }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle('profiles:select-path', async (event, picker: ProfilePicker, currentPath: string) => {
    if (picker !== 'directory' && !(picker in PICKER_FILTERS)) return { canceled: true }
    const sender = BrowserWindow.fromWebContents(event.sender)
    const key = [...toolWindows.entries()].find(([, win]) => win === sender)?.[0] || 'settings'
    return selectProfilePath(key, picker, currentPath || '')
  })

  // ── Scheduler ──

  const respond = <T extends object>(action: () => T): ({ success: true } & T) | { success: false; error: string } => {
    try {
      return { success: true, ...action() }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  ipcMain.handle('schedules:list', async () => respond(() => ({ ...listSchedules(), history: readHistory(30) })))
  ipcMain.handle('schedules:save', async (_event, input: ScheduleSaveInput) => (
    respond(() => ({ schedule: saveSchedule(input) }))
  ))
  ipcMain.handle('schedules:delete', async (_event, id: string) => (
    respond(() => {
      deleteSchedule(id)
      return {}
    })
  ))

  // ── AI integration ──

  ipcMain.handle('ai:info', async () => ({
    // The packaged EXE runs the CLI itself, so teammates do not need Node.
    command: app.isPackaged ? process.execPath : 'node',
    args: [getCliPath(), 'mcp'],
    env: app.isPackaged ? { ELECTRON_RUN_AS_NODE: '1' } : {},
    cliAvailable: fs.existsSync(getCliPath()),
    skillDir: getSkillDir(),
    configPath: getConfigPath(),
  }))
  ipcMain.handle('clipboard:write', async (_event, text: string) => clipboard.writeText(text))

  ipcMain.handle('pso-dump:run', async (_event, config: Record<string, unknown>) => runPsoDump(config))
  ipcMain.handle('pso-dump:load-csv', async () => loadPsoCsv())
  ipcMain.handle('pso-dump:translate', async (_event, pipelineCsvPath: string) => translatePsoCsv(pipelineCsvPath))
  ipcMain.handle('pso-dump:open-asset', async (_event, assetPath: string) => openPsoAsset(assetPath))
  ipcMain.handle('pso-dump:open-output', async (_event, outputPath: string) => {
    if (!outputPath || !fs.existsSync(outputPath)) return { success: false, error: 'Output file was not found.' }
    const error = await shell.openPath(outputPath)
    return error ? { success: false, error } : { success: true }
  })
  ipcMain.handle(
    'remote-command:send',
    async (_event, host: string, port: string, command: string) => sendRemoteCommand(host, port, command),
  )
  ipcMain.handle('niagara-debugger:select-asset', async () => selectNiagaraAsset())
  ipcMain.handle('shortcuts:list', async () => {
    try {
      return { success: true, shortcuts: listCommandShortcuts() }
    } catch (error) {
      return {
        success: false,
        shortcuts: [],
        error: error instanceof Error ? error.message : 'Failed to load shortcuts.',
      }
    }
  })
  ipcMain.handle('shortcuts:save', async (_event, input: CommandShortcutSaveInput) => {
    try {
      return { success: true, shortcut: saveCommandShortcut(input) }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to save shortcut.',
      }
    }
  })
  ipcMain.handle('shortcuts:delete', async (_event, id: string) => {
    try {
      deleteCommandShortcut(id)
      return { success: true }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to delete shortcut.',
      }
    }
  })

  // ── Logcat ──

  ipcMain.handle('asset-preview:load', async (): Promise<AssetPreviewConfigResult> => {
    const state = assetPreview.getState()
    try {
      return { success: true, settings: loadPreviewSettings(), assets: loadPreviewAssets(), state }
    } catch (error) {
      return { success: false, assets: [], state, error: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle('asset-preview:run', async (_event, action: AssetPreviewAction) => {
    try {
      if (!connectedDevice) throw new Error('No ADB device is selected.')
      return await assetPreview.run(connectedDevice, loadPreviewSettings(), action)
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : String(error),
        state: assetPreview.getState(),
      }
    }
  })
  ipcMain.handle('asset-preview:open-folder', async () => {
    const error = await shell.openPath(getAssetPreviewDir())
    return { success: !error, error: error || undefined }
  })

  ipcMain.handle('adb:start-logcat', async () => {
    adbManager.startLogcat()
  })

  ipcMain.handle('adb:stop-logcat', async () => {
    adbManager.stopLogcat()
  })

  ipcMain.handle('adb:clear-logcat', async () => {
    return adbManager.clearLogcat()
  })

  adbManager.on('batch', (lines: string[]) => {
    mainWindow?.webContents.send('logcat:batch', lines)
  })

  adbManager.on('status', (status: string) => {
    if (status === 'started') {
      connectionStatus = 'connected'
      broadcastStatus()
    } else if (status === 'stopped') {
      // Only set disconnected if logcat was intentionally stopped (not by device loss)
      // Device loss is handled by handleDeviceDisappeared
      if (!deviceMonitor.hasDevice()) {
        connectionStatus = 'disconnected'
        connectedDevice = null
        broadcastStatus()
      }
    }
    mainWindow?.webContents.send('logcat:status', { status })
  })

  adbManager.on('error', (message: string) => {
    mainWindow?.webContents.send('logcat:error', message)
  })

  // ── Device Monitor ──

  preferredDevice = readPreferredDevice()
  deviceMonitor = new DeviceMonitor(2000)
  deviceMonitor.on('devices', handleDevicesChanged)
  deviceMonitor.start()

  // ── Windows ──

  ipcMain.handle('window:open', async (_event, key: string) => {
    if (isToolWindowKey(key)) openToolWindow(key)
  })
}

// ── App Lifecycle ─────────────────────────────────────────

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark' // Matches the native title bar to the UI.
  setupIpcHandlers()
  createMainWindow()
  try {
    ensureRunner() // Resume enabled schedules after a reboot.
  } catch {
    // The Scheduler window reports unreadable schedule files.
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  adbManager?.stopLogcat()
  deviceMonitor?.stop()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  adbManager?.stopLogcat()
  deviceMonitor?.stop()
})

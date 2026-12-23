/// <reference types="vite/client" />

declare const __APP_VERSION__: string

declare module '*.module.css' {
  const classes: { readonly [key: string]: string }
  export default classes
}

interface ConnectionStatusPayload {
  status: 'disconnected' | 'connecting' | 'connected'
  device: string | null
  devices: AdbDeviceInfo[]
}

interface AdbDeviceInfo {
  serial: string
  state: string
}

interface CotfServerConfig {
  ueCmdBinary: string
  projectPath: string
  abslogDir: string
  fixedArgs: string
}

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
interface AutoTestRow {
  id: number
  command: string
  waitSeconds: number
}

interface AutoTestOpenCsvResult {
  canceled?: boolean
  path?: string
  rows?: AutoTestRow[]
  error?: string
}

interface AutoTestRunResult {
  success: boolean
  error?: string
  stdout: string
  stderr: string
}

interface TextureMemoryRow {
  id: number
  cookedDimensions: string
  cookedKB: number
  authoredBias: string
  currentDimensions: string
  currentKB: number
  format: string
  lodGroup: string
  name: string
  streaming: string
  unknownRef: string
  virtualTexture: string
  usageCount: number
  numMips: number
  uncompressed: string
}

interface TextureMemoryReport {
  rows: TextureMemoryRow[]
  summaryLines: string[]
  totals: {
    textureCount: number
    currentKB: number
    cookedKB: number
    streamingCount: number
    virtualTextureCount: number
  }
}

interface TextureMemoryResult {
  canceled?: boolean
  success?: boolean
  path?: string
  remotePath?: string
  report?: TextureMemoryReport
  error?: string
}

type ObjectMemoryKind = 'static-mesh' | 'skeletal-mesh' | 'static-mesh-component'

interface ObjectMemoryRow {
  id: number
  className: string
  objectPath: string
  numKB: number
  maxKB: number
  resExcKB: number
  resExcDedSysKB: number
  resExcDedVidKB: number
  resExcUnkKB: number
}

interface ObjectMemoryReport {
  kind: ObjectMemoryKind
  rows: ObjectMemoryRow[]
  summaryLines: string[]
  totals: {
    objectCount: number
    numKB: number
    maxKB: number
    resExcKB: number
    resExcDedSysKB: number
    resExcDedVidKB: number
    resExcUnkKB: number
  }
}

interface ObjectMemoryResult {
  canceled?: boolean
  success?: boolean
  path?: string
  remotePath?: string
  report?: ObjectMemoryReport
  error?: string
}

type EnvProfile = import('./src/types/profile').EnvProfile
type ProfileState = import('./src/types/profile').ProfileState
type ProfilePicker = import('./src/types/profile').ProfilePicker
type ActionResult<T = object> = ({ success: true } & T) | { success: false; error: string }

interface PathSelection {
  canceled: boolean
  path?: string
}

interface AiInfo {
  command: string
  args: string[]
  env: Record<string, string>
  cliAvailable: boolean
  skillDir: string
  configPath: string
}

interface ScheduleHistoryEntry {
  schedule: string
  device: string
  startedAt: string
  finishedAt: string
  result: 'success' | 'failed' | 'cancelled'
  error: string
}

interface PsoDumpRunResult {
  success: boolean
  logPath?: string
  csvPath?: string
  report?: import('./src/services/pso-dump').PsoDumpReport
  error?: string
}

interface PsoCsvResult {
  canceled?: boolean
  success?: boolean
  path?: string
  stableCsvPath?: string
  report?: import('./src/services/pso-dump').PsoDumpReport
  resolvedReferences?: number
  totalReferences?: number
  error?: string
}

interface RemoteCommandResult {
  success: boolean
  url?: string
  curlCommand?: string
  statusCode?: number
  response?: string
  error?: string
}

interface NiagaraAssetResult {
  canceled: boolean
  path?: string
  systemPath?: string
  error?: string
}

type CommandShortcut = import('./src/types/command-shortcut').CommandShortcut
type CommandShortcutSaveInput = import('./src/types/command-shortcut').CommandShortcutSaveInput
type CommandShortcutListResult = import('./src/types/command-shortcut').CommandShortcutListResult
type CommandShortcutSaveResult = import('./src/types/command-shortcut').CommandShortcutSaveResult

interface ElectronAPI {
  sendCommand: (cmd: string, deviceSerial?: string | null) => Promise<AdbResult>
  listPackages: () => Promise<AdbResult<{ packages: string[] }>>
  listActivities: (pkg: string) => Promise<AdbResult<{ activities: string[] }>>
  launchActivity: (activity: string, params: string) => Promise<AdbResult>
  injectAdvancedLaunch: (content: string, injectPath: string) => Promise<AdvancedLaunchInjectResult>
  captureScreenshot: () => Promise<AdbResult<{ filename: string; localPath: string }>>
  listScreenshots: () => Promise<AdbResult<{ files: ScreenshotFile[] }>>
  getScreenshotDataUrl: (screenshotPath: string) => Promise<AdbResult<{ dataUrl: string }>>
  getScreenshotPath: () => Promise<string>
  getDataPath: () => Promise<string>

  connect: () => Promise<{ success: boolean; status: string; device?: string }>
  selectDevice: (serial: string) => Promise<{
    success: boolean
    status?: string
    device?: string | null
    error?: string
  }>
  getConnectionStatus: () => Promise<ConnectionStatusPayload>
  onConnectionStatus: (callback: (payload: ConnectionStatusPayload) => void) => () => void

  configLoad: () => Promise<Partial<import('./src/types/config').AppConfig>>
  configSave: (config: Partial<import('./src/types/config').AppConfig>) => Promise<void>

  loadProfiles: () => Promise<ProfileState>
  saveProfile: (profile: Partial<EnvProfile>) => Promise<ActionResult<{ profile: EnvProfile }>>
  deleteProfile: (id: string) => Promise<ActionResult>
  activateProfile: (id: string) => Promise<ActionResult>
  detectWorkspace: (workspaceRoot: string) => Promise<ActionResult<{ fields: Partial<EnvProfile> }>>
  selectPath: (picker: ProfilePicker, currentPath: string) => Promise<PathSelection>
  onProfilesChanged: (callback: (state: ProfileState) => void) => () => void

  listSchedules: () => Promise<ActionResult<
    import('./src/types/schedule').ScheduleListResult & { history: ScheduleHistoryEntry[] }
  >>
  saveSchedule: (
    schedule: import('./src/types/schedule').ScheduleSaveInput,
  ) => Promise<ActionResult<{ schedule: import('./src/types/schedule').Schedule }>>
  deleteSchedule: (id: string) => Promise<ActionResult>

  getAiInfo: () => Promise<AiInfo>
  copyText: (text: string) => Promise<void>

  openWindow: (key: import('./src/types/tool-windows').ToolWindowKey) => Promise<void>
  launchCotfServer: (config: CotfServerConfig) => Promise<CotfLaunchResult>
  pullLogs: (config: PullLogsConfig) => Promise<PullLogsResult>
  openAutoTestCsv: (scriptsDir: string) => Promise<AutoTestOpenCsvResult>
  runAutoTestCommand: (
    command: string,
    deviceSerial?: string | null,
  ) => Promise<AutoTestRunResult>
  openTextureMemreport: () => Promise<TextureMemoryResult>
  captureTextureMemreport: () => Promise<TextureMemoryResult>
  openObjectMemreport: (kind: ObjectMemoryKind) => Promise<ObjectMemoryResult>
  captureObjectMemreport: (kind: ObjectMemoryKind) => Promise<ObjectMemoryResult>
  runPsoDump: (config: {
    mode: import('./src/services/pso-dump').PsoDumpMode
    pipelineCacheFile: string
    stableKeyFile: string
    projectPath: string
    editorCommandLineExe: string
  }) => Promise<PsoDumpRunResult>
  loadPsoDumpCsv: () => Promise<PsoCsvResult>
  translatePsoDump: (pipelineCsvPath: string) => Promise<PsoCsvResult>
  openPsoAsset: (assetPath: string) => Promise<{ success: boolean; error?: string }>
  openPsoOutput: (outputPath: string) => Promise<{ success: boolean; error?: string }>
  sendRemoteCommand: (host: string, port: string, command: string) => Promise<RemoteCommandResult>
  selectNiagaraAsset: () => Promise<NiagaraAssetResult>
  listCommandShortcuts: () => Promise<CommandShortcutListResult>
  saveCommandShortcut: (shortcut: CommandShortcutSaveInput) => Promise<CommandShortcutSaveResult>
  deleteCommandShortcut: (id: string) => Promise<{ success: boolean; error?: string }>

  loadAssetPreview: () => Promise<import('./src/types/asset-preview').AssetPreviewConfigResult>
  runAssetPreview: (
    action: import('./src/types/asset-preview').AssetPreviewAction,
  ) => Promise<import('./src/types/asset-preview').AssetPreviewActionResult>
  openAssetPreviewFolder: () => Promise<{ success: boolean; error?: string }>

  onLogcatBatch: (callback: (lines: string[]) => void) => () => void
  onLogcatStatus: (callback: (status: 'started' | 'stopped' | 'error', message?: string) => void) => () => void
  onLogcatError: (callback: (message: string) => void) => () => void

  startLogcat: () => Promise<void>
  stopLogcat: () => Promise<void>
  clearLogcat: () => Promise<AdbResult>
}

interface Window {
  electronAPI: ElectronAPI
}

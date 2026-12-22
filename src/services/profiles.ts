import {
  PROFILE_FIELDS,
  type EnvProfile,
  type ProfileField,
  type ProfileState,
} from '../types/profile'

/** Pure profile logic shared by the renderer, main process, CLI and MCP server. */

const DEFAULT_PACKAGE = 'net.boomgame'
const DEFAULT_PROJECT_NAME = 'tankshooter'
const DEFAULT_COTF_ARGS = '-run=cook -cookonthefly -unattended -CrashForUAT -AllowStdOutLogVerbosity -ddc=DerivedDataBackendGraph -unversioned -iterate'

export function deriveAndroidFields(
  packageName: string,
  projectName: string,
): Pick<EnvProfile, 'packageName' | 'activity' | 'androidProject' | 'injectPath' | 'androidSavedPath'> {
  const base = `/sdcard/Android/data/${packageName}/files/UnrealGame/${projectName}`
  return {
    packageName,
    activity: `${packageName}/com.epicgames.unreal.SplashActivity`,
    androidProject: `../../../${projectName}/${projectName}.uproject`,
    injectPath: base,
    androidSavedPath: `${base}/${projectName}/Saved/`,
  }
}

/** The workspace layout used when nothing better can be found on disk. */
export function deriveWorkspaceFields(
  workspaceRoot: string,
): Pick<EnvProfile, 'workspaceRoot' | 'projectPath' | 'editorExe' | 'editorCommandLineExe'> {
  const root = workspaceRoot.trim().replace(/[\\/]+$/, '')
  const binaries = `${root}\\UnrealEngine\\Engine\\Binaries\\Win64`
  return {
    workspaceRoot: root,
    projectPath: `${root}\\boom\\client5\\${DEFAULT_PROJECT_NAME}.uproject`,
    editorExe: `${binaries}\\UnrealEditor.exe`,
    editorCommandLineExe: `${binaries}\\UnrealEditor-Cmd.exe`,
  }
}

export function deriveCotfLogDir(tempDir: string, workspaceRoot: string): string {
  if (!workspaceRoot) return ''
  const folder = `${workspaceRoot}\\UnrealEngine`.replace(/:/g, '').replace(/[\\/]+/g, '+')
  return `${tempDir.replace(/[\\/]+$/, '')}\\${folder}\\Logs`
}

export function projectNameFromPath(projectPath: string): string {
  const file = projectPath.split(/[\\/]/).pop() || ''
  return file.replace(/\.uproject$/i, '') || DEFAULT_PROJECT_NAME
}

export function createProfile(id: string, name: string, workspaceRoot: string, tempDir: string): EnvProfile {
  return {
    id,
    name,
    ...(workspaceRoot
      ? deriveWorkspaceFields(workspaceRoot)
      : { workspaceRoot: '', projectPath: '', editorExe: '', editorCommandLineExe: '' }),
    scriptsDir: '',
    ...deriveAndroidFields(DEFAULT_PACKAGE, DEFAULT_PROJECT_NAME),
    pullDestinationDir: './',
    cotfLogDir: deriveCotfLogDir(tempDir, workspaceRoot),
    cotfArgs: DEFAULT_COTF_ARGS,
    fileHostIp: '127.0.0.1+10.183.74.12',
    deviceIp: '',
    devicePort: '24002',
    pipelineCacheFile: '',
    stableKeyFile: '',
  }
}

export function normalizeProfile(value: unknown): EnvProfile | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : ''
  if (!id || !name) return null
  const profile = { id, name } as EnvProfile
  for (const field of PROFILE_FIELDS) {
    const raw = candidate[field]
    profile[field] = typeof raw === 'string' ? raw.trim() : ''
  }
  return profile
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function isUnder(filePath: string, root: string): boolean {
  const normalize = (value: string) => value.replace(/\//g, '\\').toLowerCase()
  return normalize(filePath).startsWith(`${normalize(root)}\\`)
}

function rootFromProjectPath(projectPath: string): string {
  // <root>\boom\client5\project.uproject
  return projectPath.split(/[\\/]/).slice(0, -3).join('\\')
}

/**
 * Builds the first set of profiles from the pre-profile configuration, where
 * every tool stored its own copy of the same paths.
 */
export function migrateLegacyConfig(config: Record<string, unknown>, tempDir: string): ProfileState {
  const profiles = [
    createProfile('dev', 'Dev', 'D:\\workspace\\client_dev', tempDir),
    createProfile('stable', 'Stable', 'D:\\workspace\\client_stable', tempDir),
    createProfile('master', 'Master', 'D:\\workspace\\client_master', tempDir),
  ]
  const cotfServer = asRecord(config.cotfServer)
  const cotfClient = asRecord(config.cotfClient)
  const pullLogs = asRecord(config.pullLogs)
  const advancedLaunch = asRecord(config.advancedLaunch)
  const psoDump = asRecord(config.psoDump)
  const globalSettings = asRecord(config.globalSettings)

  const assign = (target: EnvProfile, field: ProfileField, value: unknown): void => {
    if (typeof value === 'string' && value.trim()) target[field] = value.trim()
  }

  // These values were shared by every environment, so every profile gets them.
  for (const profile of profiles) {
    const activity = config.launchActivity || advancedLaunch.activity || cotfClient.activity
    assign(profile, 'activity', activity)
    if (typeof activity === 'string' && activity.includes('/')) {
      assign(profile, 'packageName', activity.split('/')[0])
    }
    assign(profile, 'injectPath', advancedLaunch.injectPath)
    assign(profile, 'androidProject', cotfClient.project)
    assign(profile, 'fileHostIp', cotfClient.filehostip)
    assign(profile, 'androidSavedPath', pullLogs.androidSavedPath)
    assign(profile, 'pullDestinationDir', pullLogs.destinationDir)
    assign(profile, 'cotfArgs', cotfServer.fixedArgs)
    assign(profile, 'pipelineCacheFile', psoDump.pipelineCacheFile)
    assign(profile, 'stableKeyFile', psoDump.stableKeyFile)
  }

  // Workspace paths belong to the one profile whose checkout they point into.
  const profileFor = (projectPath: unknown): EnvProfile | null => {
    if (typeof projectPath !== 'string' || !projectPath.trim()) return null
    const match = profiles.find((profile) => isUnder(projectPath, profile.workspaceRoot))
    if (match) return match
    const root = rootFromProjectPath(projectPath.trim())
    const imported: EnvProfile = {
      ...profiles[0],
      ...deriveWorkspaceFields(root),
      id: `imported-${profiles.length - 2}`,
      name: root.split('\\').pop() || 'Imported',
      cotfLogDir: deriveCotfLogDir(tempDir, root),
    }
    profiles.push(imported)
    return imported
  }

  const cotfProfile = profileFor(cotfServer.projectPath)
  if (cotfProfile) {
    assign(cotfProfile, 'projectPath', cotfServer.projectPath)
    assign(cotfProfile, 'editorCommandLineExe', cotfServer.ueCmdBinary)
    assign(cotfProfile, 'cotfLogDir', cotfServer.abslogDir)
  }
  const settingsProfile = profileFor(globalSettings.projectPath)
  if (settingsProfile) {
    assign(settingsProfile, 'projectPath', globalSettings.projectPath)
    assign(settingsProfile, 'editorExe', globalSettings.editorExe)
    assign(settingsProfile, 'editorCommandLineExe', globalSettings.editorCommandLineExe)
  }

  return { profiles, activeProfileId: (settingsProfile || cotfProfile || profiles[0]).id }
}

export function readProfileState(config: Record<string, unknown>): ProfileState | null {
  if (!Array.isArray(config.profiles)) return null
  const seen = new Set<string>()
  const profiles = config.profiles
    .map(normalizeProfile)
    .filter((profile): profile is EnvProfile => {
      if (!profile || seen.has(profile.id)) return false
      seen.add(profile.id)
      return true
    })
  if (profiles.length === 0) return null
  const requested = typeof config.activeProfileId === 'string' ? config.activeProfileId : ''
  const active = profiles.find((profile) => profile.id === requested) || profiles[0]
  return { profiles, activeProfileId: active.id }
}

export function getActiveProfile(state: ProfileState): EnvProfile {
  return state.profiles.find((profile) => profile.id === state.activeProfileId) || state.profiles[0]
}

/** Finds a profile by id or, case-insensitively, by name. */
export function findProfile(state: ProfileState, idOrName: string): EnvProfile | undefined {
  const key = idOrName.trim().toLowerCase()
  return state.profiles.find((profile) => profile.id.toLowerCase() === key)
    || state.profiles.find((profile) => profile.name.toLowerCase() === key)
}

/**
 * An environment profile holds every path / package / host value that differs
 * between running environments (Dev, Stable, Master, ...). Tool screens, the
 * CLI and the MCP server all read their defaults from the active profile.
 */
export interface EnvProfile {
  id: string
  name: string

  // Workspace
  workspaceRoot: string
  projectPath: string
  editorExe: string
  editorCommandLineExe: string
  scriptsDir: string

  // Android application
  packageName: string
  activity: string
  androidProject: string
  injectPath: string
  androidSavedPath: string
  pullDestinationDir: string

  // Cook on the fly
  cotfLogDir: string
  cotfArgs: string
  fileHostIp: string

  // Remote (WiFi) console
  deviceIp: string
  devicePort: string

  // PSO tools
  pipelineCacheFile: string
  stableKeyFile: string
}

export type ProfileField = Exclude<keyof EnvProfile, 'id' | 'name'>

export type ProfilePicker = 'directory' | 'exe' | 'uproject' | 'upipelinecache' | 'shk'

export interface ProfileState {
  profiles: EnvProfile[]
  activeProfileId: string
}

export interface ProfileFieldDefinition {
  field: ProfileField
  label: string
  hint?: string
  picker?: ProfilePicker
  multiline?: boolean
}

export interface ProfileFieldGroup {
  title: string
  description: string
  fields: ProfileFieldDefinition[]
}

export const PROFILE_FIELD_GROUPS: ProfileFieldGroup[] = [
  {
    title: 'Workspace',
    description: 'Used by COTF Server, PSO Dump, Niagara Debugger and Auto Test.',
    fields: [
      { field: 'workspaceRoot', label: 'Working path', hint: 'Root of the checkout, for example D:\\workspace\\client_dev', picker: 'directory' },
      { field: 'projectPath', label: 'Project (.uproject)', picker: 'uproject' },
      { field: 'editorExe', label: 'Editor EXE', picker: 'exe' },
      { field: 'editorCommandLineExe', label: 'Editor command line EXE', picker: 'exe' },
      { field: 'scriptsDir', label: 'Auto Test scripts', hint: 'Leave empty to use the bundled autotestscripts folder', picker: 'directory' },
    ],
  },
  {
    title: 'Android app',
    description: 'Used by Launch, Advanced Launch, COTF Client and Pull Logs.',
    fields: [
      { field: 'packageName', label: 'Package name' },
      { field: 'activity', label: 'Launch activity' },
      { field: 'androidProject', label: 'Project path on device', hint: 'Passed as -project to the client' },
      { field: 'injectPath', label: 'UECommandLine.txt folder' },
      { field: 'androidSavedPath', label: 'Saved folder on device' },
      { field: 'pullDestinationDir', label: 'Pull destination', picker: 'directory' },
    ],
  },
  {
    title: 'Cook on the fly',
    description: 'Used by COTF Server and COTF Client.',
    fields: [
      { field: 'fileHostIp', label: 'File host IP', hint: 'Separate several addresses with +' },
      { field: 'cotfLogDir', label: 'Server log folder', picker: 'directory' },
      { field: 'cotfArgs', label: 'Server arguments', multiline: true },
    ],
  },
  {
    title: 'Remote console',
    description: 'Used by the WiFi mode of Auto Test, Command Palette 2 and Niagara Debugger.',
    fields: [
      { field: 'deviceIp', label: 'Device IP' },
      { field: 'devicePort', label: 'Port' },
    ],
  },
  {
    title: 'PSO',
    description: 'Used by PSO Dump.',
    fields: [
      { field: 'pipelineCacheFile', label: 'Pipeline cache file', picker: 'upipelinecache' },
      { field: 'stableKeyFile', label: 'Stable key file', picker: 'shk' },
    ],
  },
]

export const PROFILE_FIELDS: ProfileField[] = PROFILE_FIELD_GROUPS
  .flatMap((group) => group.fields.map((definition) => definition.field))

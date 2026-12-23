import fs from 'fs'
import path from 'path'
import {
  captureScreenshot,
  dumpLogcat,
  launchApp,
  listDevices,
  listPackages,
  resolveDevice,
  shell,
  stopApp,
} from '../core/adb'
import { loadProfileState, readConfig, resolveProfile, saveProfile, setActiveProfile } from '../core/config-store'
import { getCaptureDir, normalizeSteps, runSteps, type RunStepsResult } from '../core/jobs'
import { getMeshCheckProgress, requestMeshCheckStop, startMeshCheck, writeMeshCheckReport } from '../core/mesh-check'
import {
  buildCommandLine,
  captureMemreport,
  createPullDestination,
  openLauncher,
  pullFolder,
  pushCommandLineFile,
  writeCommandLineFile,
  writeCotfLauncher,
} from '../core/operations'
import { ensureDir, getBundledScriptsDir } from '../core/paths'
import { deleteSchedule, listSchedules, MIN_INTERVAL_SECONDS, readHistory, saveSchedule } from '../core/scheduler'
import { listCommandShortcuts } from '../core/shortcuts'
import { parseAutoTestCsv } from '../services/auto-test'
import { shouldDisplayLog } from '../services/log-processor'
import { OBJECT_MEMORY_DEFINITIONS, parseObjectMemoryReport, type ObjectMemoryKind } from '../services/object-memory'
import { getActiveProfile } from '../services/profiles'
import { parseTextureMemoryReport } from '../services/texture-memory'
import type { LogLevel } from '../types/log'
import { PROFILE_FIELDS, type EnvProfile } from '../types/profile'
import type { JobStep } from '../types/schedule'

/** One registry, exposed by both the MCP server and the command line. */

export interface JsonSchema {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object'
  description?: string
  enum?: string[]
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  required?: string[]
  minimum?: number
  maximum?: number
  additionalProperties?: boolean
}

export interface ToolResult {
  data: unknown
  /** PNG file returned to the model as an image. */
  imagePath?: string
  isError?: boolean
}

// Validated against `inputSchema` before a handler runs.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolArgs = any

export interface Tool {
  name: string
  description: string
  inputSchema: JsonSchema
  readOnly?: boolean
  handler: (args: ToolArgs) => Promise<ToolResult> | ToolResult
}

const DEVICE: JsonSchema = {
  type: 'string',
  description: 'ADB serial. Defaults to the device selected in the app, or the only connected one.',
}
const PROFILE: JsonSchema = { type: 'string', description: 'Profile name or id. Defaults to the active profile.' }

const STEP: JsonSchema = {
  type: 'object',
  properties: {
    type: {
      type: 'string',
      enum: ['console', 'shell', 'launch', 'stop', 'screenshot'],
      description: 'console (default) = Unreal console command; shell = adb shell; launch = start the app with `command` as its UE command line; stop = force-stop the app.',
    },
    command: { type: 'string' },
    waitSeconds: { type: 'number', minimum: 0, description: 'Pause after this step.' },
  },
  additionalProperties: false,
}

const object = (properties: Record<string, JsonSchema> = {}, required: string[] = []): JsonSchema => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
})

const MAX_INLINE_SECONDS = 45

function assertInline(steps: JobStep[]): void {
  const total = steps.slice(0, -1).reduce((sum, step) => sum + step.waitSeconds, 0)
  if (total > MAX_INLINE_SECONDS) {
    throw new Error(`These steps wait ${total}s in total. Use schedule_save with maxRuns 1 to run them in the background.`)
  }
}

function summarizeRun(device: string, steps: JobStep[], result: RunStepsResult): ToolResult {
  return {
    data: { device, steps: steps.length, succeeded: steps.length - result.failures.length, failures: result.failures },
    isError: result.failures.length > 0,
  }
}

function resolveScript(script: string, scriptsDir: string): string {
  const names = path.extname(script) ? [script] : [script, `${script}.csv`]
  const roots = [scriptsDir, getBundledScriptsDir()].filter(Boolean)
  const candidates = names.flatMap((name) => path.isAbsolute(name) ? [name] : roots.map((root) => path.join(root, name)))
  const found = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
  if (!found) throw new Error(`Script not found: ${script}. Looked in ${roots.join(', ')}.`)
  return found
}

function loadScript(script: string): JobStep[] {
  const rows = parseAutoTestCsv(fs.readFileSync(resolveScript(script, resolveProfile().scriptsDir), 'utf-8'))
  if (rows.length === 0) throw new Error(`${script} has no runnable commands.`)
  return rows.map((row) => ({ type: 'console', command: row.command, waitSeconds: row.waitSeconds }))
}

function listScripts(): string[] {
  const directory = resolveProfile().scriptsDir || getBundledScriptsDir()
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory).filter((name) => name.toLowerCase().endsWith('.csv'))
}

const profileProperties = Object.fromEntries(PROFILE_FIELDS.map((field) => [field, { type: 'string' } as JsonSchema]))

export const TOOLS: Tool[] = [
  {
    name: 'status',
    description: 'Connected devices, the default device, the active environment profile, and running schedules. Call this first.',
    inputSchema: object(),
    readOnly: true,
    handler: async () => {
      const state = loadProfileState()
      const { schedules, runnerActive } = listSchedules()
      let devices: unknown = []
      let defaultDevice = ''
      let problem: string | undefined
      try {
        devices = await listDevices()
        defaultDevice = await resolveDevice()
      } catch (error) {
        problem = (error as Error).message
      }
      return {
        data: {
          devices,
          defaultDevice,
          problem,
          selectedInApp: readConfig().selectedDevice || '',
          activeProfile: getActiveProfile(state),
          otherProfiles: state.profiles.filter((profile) => profile.id !== state.activeProfileId).map((profile) => profile.name),
          runnerActive,
          enabledSchedules: schedules.filter((schedule) => schedule.enabled).map((schedule) => schedule.name),
        },
      }
    },
  },
  {
    name: 'console_command',
    description: `Send Unreal console commands to the running game, in order. Delivery is one-way: use logcat or screenshot to see the effect. Total waits are limited to ${MAX_INLINE_SECONDS}s.`,
    inputSchema: object({
      commands: { type: 'array', items: { type: 'string' }, description: 'For example ["stat fps", "r.ScreenPercentage 60"].' },
      waitSeconds: { type: 'number', minimum: 0, description: 'Pause between commands. Default 0.' },
      device: DEVICE,
    }, ['commands']),
    handler: async ({ commands, waitSeconds = 0, device }) => {
      const steps = normalizeSteps(commands.map((command: string) => ({ type: 'console', command, waitSeconds })))
      if (steps.length === 0) throw new Error('Provide at least one command.')
      assertInline(steps)
      const serial = await resolveDevice(device)
      return summarizeRun(serial, steps, await runSteps(steps, serial))
    },
  },
  {
    name: 'adb_shell',
    description: 'Run one command in the Android device shell and return its output.',
    inputSchema: object({
      command: { type: 'string', description: 'For example "dumpsys battery".' },
      timeoutSeconds: { type: 'number', minimum: 1, maximum: 300, description: 'Default 30.' },
      device: DEVICE,
    }, ['command']),
    handler: async ({ command, timeoutSeconds = 30, device }) => ({
      data: await shell(command, await resolveDevice(device), timeoutSeconds * 1000) || '(no output)',
    }),
  },
  {
    name: 'launch_app',
    description: 'Start the game using the profile activity. Launch arguments only apply to a fresh process, so set restart when the game may already be running.',
    inputSchema: object({
      flags: { type: 'array', items: { type: 'string' }, description: 'Raw UE flags, for example ["-opengl"].' },
      execCmds: { type: 'array', items: { type: 'string' }, description: 'Console commands for -ExecCmds.' },
      dpcvars: { type: 'array', items: { type: 'string' }, description: 'Console variables for -dpcvars, for example ["r.ScreenPercentage=60"].' },
      cookOnTheFly: { type: 'boolean', description: 'Connect to the COTF server using the profile project and file host IP.' },
      restart: { type: 'boolean', description: 'Force-stop the app first.' },
      activity: { type: 'string', description: 'Override the profile activity (package/activity).' },
      profile: PROFILE,
      device: DEVICE,
    }),
    handler: async ({ flags = [], execCmds, dpcvars, cookOnTheFly, restart, activity, profile, device }) => {
      const settings = resolveProfile(profile)
      const target = activity || settings.activity
      const cotfFlags = cookOnTheFly
        ? [`-project="${settings.androidProject}"`, `-filehostip=${settings.fileHostIp}`]
        : []
      const commandLine = buildCommandLine({ flags: [...cotfFlags, ...flags], execCmds, dpcvars })
      const serial = await resolveDevice(device)
      if (restart) await stopApp(target.split('/')[0], serial)
      return { data: { device: serial, activity: target, commandLine, output: await launchApp(target, commandLine, serial) } }
    },
  },
  {
    name: 'stop_app',
    description: 'Force-stop the game.',
    inputSchema: object({
      packageName: { type: 'string', description: 'Defaults to the profile package.' },
      profile: PROFILE,
      device: DEVICE,
    }),
    handler: async ({ packageName, profile, device }) => {
      const target = packageName || resolveProfile(profile).packageName
      const serial = await resolveDevice(device)
      await stopApp(target, serial)
      return { data: { device: serial, stopped: target } }
    },
  },
  {
    name: 'inject_command_line',
    description: 'Write UECommandLine.txt on the device. Unlike launch_app arguments it applies to every later launch until replaced.',
    inputSchema: object({
      flags: { type: 'array', items: { type: 'string' } },
      execCmds: { type: 'array', items: { type: 'string' } },
      dpcvars: { type: 'array', items: { type: 'string' } },
      profile: PROFILE,
      device: DEVICE,
    }),
    handler: async ({ flags, execCmds, dpcvars, profile, device }) => {
      const settings = resolveProfile(profile)
      const content = [settings.androidProject, buildCommandLine({ flags, execCmds, dpcvars })].filter(Boolean).join(' ')
      const serial = await resolveDevice(device)
      const { remotePath } = await pushCommandLineFile(writeCommandLineFile(content), settings.injectPath, serial)
      return { data: { device: serial, remotePath, content } }
    },
  },
  {
    name: 'logcat',
    description: 'Read recent device log lines, newest last.',
    inputSchema: object({
      lines: { type: 'integer', minimum: 1, maximum: 2000, description: 'Maximum lines returned. Default 200.' },
      filter: { type: 'string', description: 'Case-insensitive text to match.' },
      levels: { type: 'array', items: { type: 'string', enum: ['V', 'D', 'I', 'W', 'E', 'F'] } },
      unrealOnly: { type: 'boolean', description: 'Only Unreal Engine lines. Default true.' },
      device: DEVICE,
    }),
    readOnly: true,
    handler: async ({ lines = 200, filter = '', levels = [], unrealOnly = true, device }) => {
      const raw = await dumpLogcat(20_000, await resolveDevice(device))
      const selected = new Set<LogLevel>(levels)
      const matches = raw.filter((line) => shouldDisplayLog(line, filter, selected, unrealOnly))
      return {
        data: matches.length
          ? `${matches.length} matching lines${matches.length > lines ? `, showing the last ${lines}` : ''}\n${matches.slice(-lines).join('\n')}`
          : 'No matching log lines.',
      }
    },
  },
  {
    name: 'screenshot',
    description: 'Capture the device screen. Returns the image and its local path.',
    inputSchema: object({
      outputDir: { type: 'string', description: 'Local folder. Defaults to ~/.ue_console_adb/captures.' },
      device: DEVICE,
    }),
    readOnly: true,
    handler: async ({ outputDir, device }) => {
      const imagePath = await captureScreenshot(outputDir || getCaptureDir(), await resolveDevice(device))
      return { data: { path: imagePath }, imagePath }
    },
  },
  {
    name: 'static_mesh_check',
    description: 'Show static meshes of the asset list one by one on the device, alone and framed by their bounds, and record pictures, LODs, bounds and collision. Runs in the background and returns the run folder at once; the report can compare two builds. Read the static-mesh-check skill first.',
    inputSchema: object({
      max: { type: 'integer', minimum: 0, description: 'Assets, spread evenly over the list. Default 20, 0 = all.' },
      filter: { type: 'string', description: 'Only assets whose path contains all of these words.' },
      names: { type: 'array', items: { type: 'string' }, description: 'Exactly these asset names or paths.' },
      sameAs: { type: 'string', description: 'Run folder: check the same assets again, for comparing builds.' },
      resume: { type: 'string', description: 'Run folder: continue a stopped run.' },
      outputDir: { type: 'string', description: 'Report site folder. Defaults to runs/static-mesh-check in the data folder.' },
      profile: PROFILE,
      device: DEVICE,
    }),
    handler: async ({ max = 20, ...options }) => ({ data: await startMeshCheck({ max, ...options }) }),
  },
  {
    name: 'static_mesh_check_status',
    description: 'Progress of a static mesh check. Can also stop it, or write its report again.',
    inputSchema: object({
      runDir: { type: 'string', description: 'Defaults to the last run.' },
      stop: { type: 'boolean', description: 'Stop after the current asset. Continue later with resume.' },
      report: { type: 'boolean', description: 'Write the report again.' },
    }),
    handler: async ({ runDir, stop, report }) => {
      const run = getMeshCheckProgress(runDir)
      if (!run) throw new Error('No static mesh check found.')
      if (stop && run.progress.state === 'running') requestMeshCheckStop(run.runDir)
      return { data: { runDir: run.runDir, ...run.progress, ...(report ? { report: await writeMeshCheckReport(run.runDir) } : {}) } }
    },
  },
  {
    name: 'list_packages',
    description: 'List installed third-party packages.',
    inputSchema: object({ device: DEVICE }),
    readOnly: true,
    handler: async ({ device }) => ({ data: await listPackages(await resolveDevice(device)) }),
  },
  {
    name: 'pull_logs',
    description: 'Copy the game\'s Saved folder (logs, profiling, crashes) from the device into a new timestamped local folder.',
    inputSchema: object({
      remotePath: { type: 'string', description: 'Defaults to the profile Saved folder. Append Logs to copy only logs.' },
      destinationDir: { type: 'string', description: 'Defaults to the profile pull destination.' },
      profile: PROFILE,
      device: DEVICE,
    }),
    handler: async ({ remotePath, destinationDir, profile, device }) => {
      const settings = resolveProfile(profile)
      const source = remotePath || settings.androidSavedPath
      if (!source) throw new Error('No Saved folder is configured in the profile.')
      const serial = await resolveDevice(device)
      const destination = createPullDestination(destinationDir || settings.pullDestinationDir)
      return { data: { device: serial, source, ...await pullFolder(source, destination, serial) } }
    },
  },
  {
    name: 'memory_report',
    description: 'Run memreport -full on the device, wait for it (up to 90s), and return the largest entries. The game must be running.',
    inputSchema: object({
      kind: { type: 'string', enum: ['texture', ...Object.keys(OBJECT_MEMORY_DEFINITIONS)], description: 'Default texture.' },
      top: { type: 'integer', minimum: 1, maximum: 200, description: 'Entries returned. Default 20.' },
      file: { type: 'string', description: 'Analyze this local .memreport instead of capturing a new one.' },
      device: DEVICE,
    }),
    handler: async ({ kind = 'texture', top = 20, file, device }) => {
      const reportPath = file || (await captureMemreport(
        ensureDir(path.join(getCaptureDir(), 'memreports')),
        await resolveDevice(device),
      )).localPath
      const content = fs.readFileSync(reportPath, 'utf-8')
      if (kind === 'texture') {
        const report = parseTextureMemoryReport(content)
        const rows = [...report.rows].sort((a, b) => b.currentKB - a.currentKB).slice(0, top)
          .map(({ name, currentKB, currentDimensions, format, lodGroup, streaming }) => ({ name, currentKB, currentDimensions, format, lodGroup, streaming }))
        return { data: { reportPath, totals: report.totals, top: rows } }
      }
      const report = parseObjectMemoryReport(content, kind as ObjectMemoryKind)
      const rows = [...report.rows].sort((a, b) => b.resExcKB - a.resExcKB).slice(0, top)
        .map(({ objectPath, numKB, maxKB, resExcKB }) => ({ objectPath, numKB, maxKB, resExcKB }))
      return { data: { reportPath, totals: report.totals, top: rows } }
    },
  },
  {
    name: 'start_cotf_server',
    description: 'Start the Unreal cook-on-the-fly server for a profile in its own console window. It keeps running until that window is closed.',
    inputSchema: object({ profile: PROFILE }),
    handler: async ({ profile }) => {
      const settings = resolveProfile(profile)
      const launch = writeCotfLauncher({
        ueCmdBinary: settings.editorCommandLineExe,
        projectPath: settings.projectPath,
        abslogDir: settings.cotfLogDir,
        fixedArgs: settings.cotfArgs,
      })
      await openLauncher(launch.launcherPath)
      return { data: { profile: settings.name, ...launch } }
    },
  },
  {
    name: 'list_shortcuts',
    description: 'List Command Palette shortcuts (named command sequences) and Auto Test CSV scripts.',
    inputSchema: object(),
    readOnly: true,
    handler: () => ({
      data: {
        shortcuts: listCommandShortcuts().map(({ name, section, description, commands }) => ({ name, section, description, commands })),
        scripts: listScripts(),
      },
    }),
  },
  {
    name: 'run_shortcut',
    description: 'Run a Command Palette shortcut by name in the background. Running it again restarts it. Follow it with schedule_list.',
    inputSchema: object({ name: { type: 'string' }, device: DEVICE }, ['name']),
    handler: ({ name, device = '' }) => {
      const matches = listCommandShortcuts().filter((shortcut) => shortcut.name.toLowerCase() === name.trim().toLowerCase())
      if (matches.length === 0) throw new Error(`Unknown shortcut "${name}". Use list_shortcuts.`)
      if (matches.length > 1) throw new Error(`Several shortcuts are named "${name}". Send its commands with console_command.`)
      // Reuse the previous one-off job so repeated runs do not pile up.
      const previous = listSchedules().schedules.find((item) => item.name === matches[0].name && item.maxRuns === 1)
      const schedule = saveSchedule({
        id: previous?.id,
        enabled: true,
        name: matches[0].name,
        maxRuns: 1,
        deviceSerial: device,
        steps: matches[0].commands.map((step) => ({ type: 'console', ...step })),
      })
      return { data: { started: schedule.name, id: schedule.id, steps: schedule.steps.length } }
    },
  },
  {
    name: 'schedule_save',
    description: 'Create or update a background job that runs steps on the device, repeatedly or once. The first run starts immediately. Jobs continue after this session ends. Pass id to update; omitted fields keep their value.',
    inputSchema: object({
      id: { type: 'string', description: 'Existing schedule to update.' },
      name: { type: 'string' },
      steps: { type: 'array', items: STEP },
      script: { type: 'string', description: 'Auto Test CSV name or path to use instead of steps.' },
      intervalSeconds: { type: 'number', minimum: MIN_INTERVAL_SECONDS, description: 'Pause between runs. Required unless maxRuns is 1.' },
      maxRuns: { type: 'integer', minimum: 0, description: '1 runs once; 0 repeats until disabled (default).' },
      enabled: { type: 'boolean', description: 'false pauses the job, true restarts it.' },
      device: DEVICE,
    }),
    handler: ({ script, steps, device, ...input }) => {
      if (script && steps) throw new Error('Provide either steps or script, not both.')
      return { data: saveSchedule({ ...input, deviceSerial: device, steps: script ? loadScript(script) : steps }) }
    },
  },
  {
    name: 'schedule_list',
    description: 'List background jobs with progress, last result and next run, plus recent run history.',
    inputSchema: object({ history: { type: 'integer', minimum: 0, maximum: 200, description: 'History entries. Default 10.' } }),
    readOnly: true,
    handler: ({ history = 10 }) => ({ data: { ...listSchedules(), history: history ? readHistory(history) : [] } }),
  },
  {
    name: 'schedule_delete',
    description: 'Delete a background job. A running job stops before its next step.',
    inputSchema: object({ id: { type: 'string' } }, ['id']),
    handler: ({ id }) => {
      deleteSchedule(id)
      return { data: { deleted: id } }
    },
  },
  {
    name: 'profile_list',
    description: 'List environment profiles with all of their paths and settings.',
    inputSchema: object(),
    readOnly: true,
    handler: () => ({ data: loadProfileState() }),
  },
  {
    name: 'profile_activate',
    description: 'Change the active profile for every tool, including the desktop app. To use another profile once, pass `profile` to a tool instead.',
    inputSchema: object({ profile: { type: 'string', description: 'Profile name or id.' } }, ['profile']),
    handler: ({ profile }) => ({ data: { active: getActiveProfile(setActiveProfile(profile)).name } }),
  },
  {
    name: 'profile_save',
    description: 'Create a profile, or update the given fields of an existing one with the same name. A new profile derives its project and editor paths from workspaceRoot.',
    inputSchema: object({ name: { type: 'string' }, ...profileProperties }, ['name']),
    handler: (input: Partial<EnvProfile>) => {
      const name = (input.name || '').trim().toLowerCase()
      const existing = loadProfileState().profiles.find((profile) => profile.name.toLowerCase() === name)
      return { data: saveProfile({ ...input, id: existing?.id, name: existing?.name || input.name }).profile }
    },
  },
]

// ── Validation ────────────────────────────────────────────

function validate(value: unknown, schema: JsonSchema, label: string): void {
  const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
  const expected = schema.type === 'integer' ? 'number' : schema.type
  if (expected && actual !== expected) throw new Error(`${label} must be ${schema.type}, not ${actual}.`)
  if (schema.enum && !schema.enum.includes(value as string)) {
    throw new Error(`${label} must be one of: ${schema.enum.join(', ')}.`)
  }
  if (typeof value === 'number') {
    if (schema.type === 'integer' && !Number.isInteger(value)) throw new Error(`${label} must be a whole number.`)
    if (schema.minimum !== undefined && value < schema.minimum) throw new Error(`${label} must be at least ${schema.minimum}.`)
    if (schema.maximum !== undefined && value > schema.maximum) throw new Error(`${label} must be at most ${schema.maximum}.`)
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, index) => validate(item, schema.items as JsonSchema, `${label}[${index}]`))
  }
  if (actual === 'object' && schema.properties) {
    const record = value as Record<string, unknown>
    for (const key of schema.required || []) {
      if (record[key] === undefined) throw new Error(`${label} is missing "${key}".`)
    }
    for (const [key, item] of Object.entries(record)) {
      if (item === undefined) continue
      const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined
      if (property) validate(item, property, key)
      else throw new Error(`${label} has an unknown field "${key}". Expected: ${Object.keys(schema.properties).join(', ') || 'none'}.`)
    }
  }
}

export function findTool(name: string): Tool | undefined {
  return TOOLS.find((tool) => tool.name === name)
}

export async function callTool(tool: Tool, args: unknown): Promise<ToolResult> {
  try {
    const input = args ?? {}
    validate(input, tool.inputSchema, 'arguments')
    return await tool.handler(input)
  } catch (error) {
    return { data: error instanceof Error ? error.message : String(error), isError: true }
  }
}

export function formatData(data: unknown): string {
  return typeof data === 'string' ? data : JSON.stringify(data, null, 2)
}

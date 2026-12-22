import { spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { quoteShell, runAdb, sendConsoleCommand, shell } from './adb'
import { getHomeDir } from './config-store'
import { ensureDir, formatTimestampForFilename } from './paths'

// ── Pull logs ─────────────────────────────────────────────

export interface PullResult {
  destinationPath: string
  stdout: string
  stderr: string
}

export function createPullDestination(destinationDir: string): string {
  const base = path.resolve(destinationDir.trim() || './')
  return ensureDir(path.join(base, `Saved_${formatTimestampForFilename()}`))
}

export async function pullFolder(
  remotePath: string,
  destinationPath: string,
  serial?: string | null,
): Promise<PullResult> {
  const { stdout, stderr } = await runAdb(['pull', remotePath, destinationPath], serial, 30 * 60_000)
  return { destinationPath, stdout: stdout.trim(), stderr: stderr.trim() }
}

// ── UECommandLine.txt ─────────────────────────────────────

export function resolveCommandLinePath(injectPath: string): { remoteDir: string; remotePath: string } {
  const requested = injectPath.trim().replace(/\\/g, '/')
  if (!/^\/[A-Za-z0-9._/+-]+$/.test(requested)) {
    throw new Error('Inject path must be an absolute Android path.')
  }
  const normalized = path.posix.normalize(requested)
  const remoteDir = path.posix.basename(normalized).toLowerCase() === 'uecommandline.txt'
    ? path.posix.dirname(normalized)
    : normalized
  return { remoteDir, remotePath: path.posix.join(remoteDir, 'UECommandLine.txt') }
}

export function writeCommandLineFile(content: string): string {
  if (!content.trim()) throw new Error('UE command line content is empty.')
  const localPath = path.join(ensureDir(path.join(getHomeDir(), 'generated')), 'UECommandLine.txt')
  fs.writeFileSync(localPath, `${content.trim()}\n`, 'utf8')
  return localPath
}

export async function pushCommandLineFile(
  localPath: string,
  injectPath: string,
  serial?: string | null,
): Promise<{ remotePath: string; stdout: string; stderr: string }> {
  const { remoteDir, remotePath } = resolveCommandLinePath(injectPath)
  await shell(`mkdir -p ${quoteShell(remoteDir)}`, serial)
  const { stdout, stderr } = await runAdb(['push', localPath, remotePath], serial)
  return { remotePath, stdout: stdout.trim(), stderr: stderr.trim() }
}

// ── Memory report ─────────────────────────────────────────

const MEMREPORT_REMOTE_ROOTS = [
  '/sdcard/Android/data',
  '/sdcard/UE4Game',
  '/sdcard/UnrealGame',
  '/sdcard/Download',
]

async function listRemoteMemreports(serial?: string | null): Promise<string[]> {
  const reports = new Set<string>()
  for (const root of MEMREPORT_REMOTE_ROOTS) {
    let output = ''
    try {
      output = (await runAdb(['shell', 'find', root, '-type', 'f', '-name', '*.memreport'], serial)).stdout
    } catch (error) {
      // `find` fails when any sub-folder is unreadable but still prints matches.
      output = (error as { stdout?: string }).stdout || ''
    }
    output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach((file) => reports.add(file))
  }
  return [...reports]
}

async function getRemoteFileSize(remotePath: string, serial?: string | null): Promise<number> {
  try {
    return Number.parseInt(await shell(`stat -c %s ${quoteShell(remotePath)}`, serial), 10) || 0
  } catch {
    return 0
  }
}

/** Runs `memreport -full`, waits for the file to stop growing, and pulls it. */
export async function captureMemreport(
  destinationDir: string,
  serial?: string | null,
  label = '',
): Promise<{ localPath: string; remotePath: string }> {
  const existing = new Set(await listRemoteMemreports(serial))
  await sendConsoleCommand('memreport -full', serial)

  const observedSizes = new Map<string, number>()
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const candidates = (await listRemoteMemreports(serial))
      .filter((file) => !existing.has(file))
      .sort()
      .reverse()
    for (const remotePath of candidates) {
      const size = await getRemoteFileSize(remotePath, serial)
      if (size > 0 && observedSizes.get(remotePath) === size) {
        const name = [formatTimestampForFilename(), label, path.posix.basename(remotePath)].filter(Boolean).join('_')
        const localPath = path.join(ensureDir(destinationDir), name)
        await runAdb(['pull', remotePath, localPath], serial, 5 * 60_000)
        return { localPath, remotePath }
      }
      observedSizes.set(remotePath, size)
    }
  }
  throw new Error('Timed out waiting for a new memreport on the device. The report may be in an unsupported Android path.')
}

// ── COTF server ───────────────────────────────────────────

export interface CotfServerOptions {
  ueCmdBinary: string
  projectPath: string
  abslogDir: string
  fixedArgs: string
}

function quoteCmdArg(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

export function writeCotfLauncher(
  options: CotfServerOptions,
): { abslogPath: string; launcherPath: string; command: string } {
  if (process.platform !== 'win32') throw new Error('COTF server launch is only supported on Windows.')
  const ueCmdBinary = options.ueCmdBinary.trim()
  const projectPath = options.projectPath.trim()
  const abslogDir = options.abslogDir.trim()
  if (!ueCmdBinary) throw new Error('UE cmd binary is required.')
  if (!projectPath) throw new Error('Project path is required.')
  if (!abslogDir) throw new Error('Abslog directory is required.')
  if (!fs.existsSync(ueCmdBinary)) throw new Error(`UE cmd binary not found: ${ueCmdBinary}`)
  if (!fs.existsSync(projectPath)) throw new Error(`Project file not found: ${projectPath}`)

  ensureDir(abslogDir)
  const timestamp = formatTimestampForFilename()
  const abslogPath = path.join(abslogDir, `CookServer_${timestamp}.log`)
  const launcherPath = path.join(abslogDir, `LaunchCOTF_${timestamp}.cmd`)
  const command = [
    quoteCmdArg(ueCmdBinary),
    quoteCmdArg(projectPath),
    options.fixedArgs.trim(),
    `-abslog=${quoteCmdArg(abslogPath)}`,
  ].filter(Boolean).join(' ')
  fs.writeFileSync(launcherPath, [
    '@echo off',
    'title COTF Server',
    'echo Launching Unreal COTF server...',
    `echo Log: ${abslogPath}`,
    'echo.',
    command,
    'echo.',
    'echo COTF server exited with code %ERRORLEVEL%.',
    'pause',
    '',
  ].join('\r\n'), 'utf-8')
  return { abslogPath, launcherPath, command }
}

/** Opens the launcher in its own console window without Electron. */
export function openLauncher(launcherPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('cmd.exe', ['/d', '/s', '/c', `"start "COTF Server" "${launcherPath}""`], {
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

// ── Unreal command line ───────────────────────────────────

export interface CommandLineOptions {
  flags?: string[]
  execCmds?: string[]
  dpcvars?: string[]
}

/** Builds a plain Unreal command line, for example `-opengl -ExecCmds="stat fps"`. */
export function buildCommandLine(options: CommandLineOptions): string {
  const clean = (values?: string[]) => (values || []).map((value) => value.trim()).filter(Boolean)
  const execCmds = clean(options.execCmds)
  const dpcvars = clean(options.dpcvars)
  return [
    ...clean(options.flags),
    execCmds.length ? `-ExecCmds="${execCmds.join(',')}"` : '',
    dpcvars.length ? `-dpcvars="${dpcvars.join(',')}"` : '',
  ].filter(Boolean).join(' ')
}

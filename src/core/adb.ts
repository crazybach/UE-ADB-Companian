import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { readConfig } from './config-store'
import { ensureDir, formatTimestampForFilename } from './paths'

/** Electron-free ADB operations. Arguments never pass through cmd.exe. */

export interface AdbOutput {
  stdout: string
  stderr: string
}

export interface AdbDevice {
  serial: string
  state: string
  model: string
}

const DEFAULT_TIMEOUT_MS = 60_000
const MAX_BUFFER = 100 * 1024 * 1024

export function adbArgs(args: string[], serial?: string | null): string[] {
  return serial ? ['-s', serial, ...args] : args
}

export function runAdb(
  args: string[],
  serial?: string | null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<AdbOutput> {
  return new Promise((resolve, reject) => {
    execFile(
      'adb',
      adbArgs(args, serial),
      { maxBuffer: MAX_BUFFER, timeout: timeoutMs, windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout, stderr })
          return
        }
        const reason = error.killed
          ? `adb ${args[0]} timed out after ${Math.round(timeoutMs / 1000)}s.`
          : stderr.trim() || stdout.trim() || error.message
        reject(Object.assign(new Error(reason), { stdout, stderr }))
      },
    )
  })
}

/** Quotes a value for the POSIX shell on the device. */
export function quoteShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export async function listDevices(): Promise<AdbDevice[]> {
  const { stdout } = await runAdb(['devices', '-l'])
  return stdout
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('*'))
    .map((line) => {
      const [serial, state] = line.split(/\s+/)
      return { serial, state: state || 'unknown', model: line.match(/model:(\S+)/)?.[1] || '' }
    })
}

/**
 * Picks the target device: the requested serial, then the device selected in
 * the app, then the only connected one. Never guesses between several devices.
 */
export async function resolveDevice(requested?: string): Promise<string> {
  const devices = await listDevices()
  const usable = devices.filter((device) => device.state === 'device')
  if (requested?.trim()) {
    const serial = requested.trim()
    const match = devices.find((device) => device.serial === serial)
    if (!match) throw new Error(`Device ${serial} is not connected.`)
    if (match.state !== 'device') throw new Error(`Device ${serial} is ${match.state}.`)
    return serial
  }
  const selected = readConfig().selectedDevice
  if (typeof selected === 'string' && usable.some((device) => device.serial === selected)) return selected
  if (usable.length === 1) return usable[0].serial
  if (usable.length === 0) throw new Error('No usable ADB device is connected.')
  throw new Error(`Several devices are connected. Specify one of: ${usable.map((device) => device.serial).join(', ')}.`)
}

export async function shell(command: string, serial?: string | null, timeoutMs?: number): Promise<string> {
  if (!command.trim()) throw new Error('Empty command')
  const { stdout, stderr } = await runAdb(['shell', command], serial, timeoutMs)
  return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n')
}

/** Sends an Unreal console command through the engine's broadcast receiver. */
export function sendConsoleCommand(command: string, serial?: string | null): Promise<string> {
  if (!command.trim()) return Promise.reject(new Error('Empty command'))
  return shell(`am broadcast -a android.intent.action.RUN -e cmd ${quoteShell(command)}`, serial)
}

export async function launchApp(activity: string, commandLine: string, serial?: string | null): Promise<string> {
  if (!activity.trim()) throw new Error('No launch activity is configured.')
  const extra = commandLine.trim() ? ` --es cmdline ${quoteShell(`${commandLine.trim()} `)}` : ''
  const output = await shell(`am start -n ${quoteShell(activity.trim())}${extra}`, serial)
  // `am start` exits with 0 even when the activity does not exist.
  if (/^Error\b/m.test(output)) throw new Error(output)
  return output
}

export async function stopApp(packageName: string, serial?: string | null): Promise<void> {
  if (!packageName.trim()) throw new Error('No package name is configured.')
  await shell(`am force-stop ${quoteShell(packageName.trim())}`, serial)
}

export async function listPackages(serial?: string | null): Promise<string[]> {
  const output = await shell('pm list packages -3', serial)
  return output.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('package:'))
    .map((line) => line.slice(8))
    .sort()
}

export async function dumpLogcat(lines: number, serial?: string | null): Promise<string[]> {
  const { stdout } = await runAdb(['logcat', '-d', '-t', String(lines)], serial)
  return stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function captureScreenshot(destinationDir: string, serial: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'adb',
      adbArgs(['exec-out', 'screencap', '-p'], serial),
      { encoding: 'buffer', maxBuffer: MAX_BUFFER, timeout: DEFAULT_TIMEOUT_MS, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.toString('utf-8').trim() || error.message))
          return
        }
        // Multi-display devices print a warning before the image data.
        const start = stdout.indexOf(PNG_SIGNATURE)
        if (start < 0) {
          reject(new Error('The device did not return a screenshot.'))
          return
        }
        try {
          const name = `${serial.replace(/[^a-zA-Z0-9._-]+/g, '_')}_${formatTimestampForFilename()}.png`
          const filePath = path.join(ensureDir(destinationDir), name)
          fs.writeFileSync(filePath, stdout.subarray(start))
          resolve(filePath)
        } catch (writeError) {
          reject(writeError)
        }
      },
    )
  })
}

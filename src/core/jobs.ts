import path from 'path'
import type { JobStep } from '../types/schedule'
import { captureScreenshot, launchApp, sendConsoleCommand, shell, stopApp } from './adb'
import { getHomeDir, resolveProfile } from './config-store'

const STEP_TYPES = ['console', 'shell', 'launch', 'stop', 'screenshot']

export function getCaptureDir(): string {
  return path.join(getHomeDir(), 'captures')
}

export function normalizeSteps(value: unknown): JobStep[] {
  if (!Array.isArray(value)) throw new Error('Steps must be a list.')
  return value.map((raw, index) => {
    const step = (raw && typeof raw === 'object' ? raw : {}) as Partial<JobStep>
    const type = step.type || 'console'
    if (!STEP_TYPES.includes(type)) throw new Error(`Step ${index + 1} has an unknown type "${type}".`)
    const command = typeof step.command === 'string' ? step.command.trim() : ''
    if (!command && (type === 'console' || type === 'shell')) throw new Error(`Step ${index + 1} needs a command.`)
    const wait = Number(step.waitSeconds)
    return { type, command, waitSeconds: Number.isFinite(wait) && wait > 0 ? wait : 0 }
  })
}

export async function runStep(step: JobStep, serial: string): Promise<string> {
  switch (step.type) {
    case 'console':
      return sendConsoleCommand(step.command, serial)
    case 'shell':
      return shell(step.command, serial)
    case 'launch':
      return launchApp(resolveProfile().activity, step.command, serial)
    case 'stop':
      await stopApp(resolveProfile().packageName, serial)
      return ''
    case 'screenshot':
      return captureScreenshot(getCaptureDir(), serial)
  }
}

export interface RunStepsOptions {
  onStep?: (index: number) => void
  /** Checked before each step and every second while waiting. */
  isCancelled?: () => boolean
}

export interface RunStepsResult {
  cancelled: boolean
  completed: number
  failures: { step: number; command: string; error: string }[]
}

/** Runs steps in order. A failed step is recorded and the sequence continues. */
export async function runSteps(
  steps: JobStep[],
  serial: string,
  options: RunStepsOptions = {},
): Promise<RunStepsResult> {
  const result: RunStepsResult = { cancelled: false, completed: 0, failures: [] }
  for (const [index, step] of steps.entries()) {
    if (options.isCancelled?.()) return { ...result, cancelled: true }
    options.onStep?.(index + 1)
    try {
      await runStep(step, serial)
    } catch (error) {
      result.failures.push({
        step: index + 1,
        command: step.command || step.type,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    result.completed += 1

    const waitUntil = Date.now() + step.waitSeconds * 1000
    while (index < steps.length - 1 && Date.now() < waitUntil) {
      if (options.isCancelled?.()) return { ...result, cancelled: true }
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000, Math.max(0, waitUntil - Date.now()))))
    }
  }
  return result
}

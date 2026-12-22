import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import type { Schedule, ScheduleListResult, ScheduleSaveInput, ScheduleState } from '../types/schedule'
import { resolveDevice } from './adb'
import { getHomeDir, withFileLock, writeFileAtomic } from './config-store'
import { normalizeSteps, runSteps } from './jobs'
import { ensureDir, getCliPath } from './paths'

/**
 * Schedules are plain JSON files. One detached runner process executes them,
 * so they work with the app closed. The runner exits by itself once nothing is
 * left to run.
 *
 *   schedules.json        definitions, written by the app, CLI and MCP server
 *   schedule-state.json   progress, written only by the runner
 *   schedule-history.log  one JSON line per run
 *   scheduler.lock        PID of the runner, touched as a heartbeat
 */

export const MIN_INTERVAL_SECONDS = 5
const HEARTBEAT_MS = 2_000
const STALE_LOCK_MS = 20_000
const MAX_HISTORY_BYTES = 1024 * 1024

const definitionsPath = () => path.join(getHomeDir(), 'schedules.json')
const statePath = () => path.join(getHomeDir(), 'schedule-state.json')
const historyPath = () => path.join(getHomeDir(), 'schedule-history.log')
const lockPath = () => path.join(getHomeDir(), 'scheduler.lock')

type StateMap = Record<string, ScheduleState>

function readJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T
}

function readSchedules(): Schedule[] {
  const value = readJson<unknown>(definitionsPath(), [])
  return Array.isArray(value) ? value as Schedule[] : []
}

function writeSchedules(schedules: Schedule[]): void {
  writeFileAtomic(definitionsPath(), JSON.stringify(schedules, null, 2))
}

function readStates(): StateMap {
  try {
    return readJson<StateMap>(statePath(), {})
  } catch {
    return {} // Progress only; it is rebuilt by the next run.
  }
}

/** State left over from before the schedule was re-armed does not count. */
function currentState(schedule: Schedule, states: StateMap): ScheduleState | null {
  const state = states[schedule.id]
  return state && state.armedAt === schedule.armedAt ? state : null
}

function isPending(schedule: Schedule, states: StateMap): boolean {
  if (!schedule.enabled) return false
  return schedule.maxRuns === 0 || (currentState(schedule, states)?.runCount || 0) < schedule.maxRuns
}

// ── Editing ───────────────────────────────────────────────

export function listSchedules(): ScheduleListResult {
  const states = readStates()
  const runnerActive = isRunnerActive()
  return {
    runnerActive,
    schedules: readSchedules().map((schedule) => {
      const state = currentState(schedule, states)
      // A runner that was killed cannot clear its own `running` flag.
      return { ...schedule, state: state && { ...state, running: state.running && runnerActive } }
    }),
  }
}

export function saveSchedule(input: ScheduleSaveInput): Schedule {
  const schedule = withFileLock(definitionsPath(), () => writeSchedule(input))
  if (schedule.enabled) ensureRunner()
  return schedule
}

function writeSchedule(input: ScheduleSaveInput): Schedule {
  const schedules = readSchedules()
  const existing = input.id ? schedules.find((schedule) => schedule.id === input.id) : undefined
  if (input.id && !existing) throw new Error(`Unknown schedule: ${input.id}`)

  const name = (input.name ?? existing?.name ?? '').trim()
  if (!name) throw new Error('Schedule name is required.')
  const steps = normalizeSteps(input.steps ?? existing?.steps ?? [])
  if (steps.length === 0) throw new Error('At least one step is required.')
  const maxRuns = Number(input.maxRuns ?? existing?.maxRuns ?? 0)
  if (!Number.isInteger(maxRuns) || maxRuns < 0) throw new Error('Maximum runs must be 0 or a positive whole number.')
  const intervalSeconds = Number(input.intervalSeconds ?? existing?.intervalSeconds ?? 0)
  if (maxRuns !== 1 && !(intervalSeconds >= MIN_INTERVAL_SECONDS)) {
    throw new Error(`Interval must be at least ${MIN_INTERVAL_SECONDS} seconds.`)
  }

  const now = new Date().toISOString()
  const schedule: Schedule = {
    id: existing?.id || randomUUID(),
    name,
    enabled: input.enabled ?? existing?.enabled ?? true,
    intervalSeconds,
    maxRuns,
    deviceSerial: (input.deviceSerial ?? existing?.deviceSerial ?? '').trim(),
    steps,
    createdAt: existing?.createdAt || now,
    armedAt: now,
  }
  writeSchedules(existing
    ? schedules.map((item) => item.id === schedule.id ? schedule : item)
    : [...schedules, schedule])
  return schedule
}

export function deleteSchedule(id: string): void {
  withFileLock(definitionsPath(), () => {
    const schedules = readSchedules()
    if (!schedules.some((schedule) => schedule.id === id)) throw new Error(`Unknown schedule: ${id}`)
    writeSchedules(schedules.filter((schedule) => schedule.id !== id))
  })
}

export function readHistory(limit = 50): Record<string, unknown>[] {
  if (!fs.existsSync(historyPath())) return []
  return fs.readFileSync(historyPath(), 'utf-8')
    .split('\n')
    .filter(Boolean)
    .slice(-limit)
    .reverse()
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>]
      } catch {
        return []
      }
    })
}

// ── Runner process ────────────────────────────────────────

function isRunnerActive(): boolean {
  try {
    return Date.now() - fs.statSync(lockPath()).mtimeMs < STALE_LOCK_MS
  } catch {
    return false
  }
}

/** Starts the background runner when a schedule is waiting and none is alive. */
export function ensureRunner(): boolean {
  const states = readStates()
  if (!readSchedules().some((schedule) => isPending(schedule, states))) return false
  if (isRunnerActive()) return true
  const child = spawn(process.execPath, [getCliPath(), 'daemon'], {
    cwd: ensureDir(getHomeDir()),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    // Lets the packaged EXE act as plain Node; ignored by a real Node binary.
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  child.on('error', () => undefined)
  child.unref()
  return true
}

function ownsLock(token: string): boolean {
  try {
    return fs.readFileSync(lockPath(), 'utf-8') === token
  } catch {
    return false
  }
}

function acquireLock(token: string): boolean {
  ensureDir(getHomeDir())
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(lockPath(), token, { flag: 'wx' })
      return true
    } catch {
      if (isRunnerActive()) return false
      fs.rmSync(lockPath(), { force: true })
    }
  }
  return false
}

function appendHistory(entry: Record<string, unknown>): void {
  const file = historyPath()
  if (fs.existsSync(file) && fs.statSync(file).size > MAX_HISTORY_BYTES) fs.renameSync(file, `${file}.old`)
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`)
}

async function runSchedule(schedule: Schedule, states: StateMap, ownLock: () => boolean): Promise<void> {
  const startedAt = new Date().toISOString()
  const previous = currentState(schedule, states)
  const state: ScheduleState = {
    armedAt: schedule.armedAt,
    running: true,
    currentStep: 0,
    runCount: previous?.runCount || 0,
    failureCount: previous?.failureCount || 0,
    lastRunAt: startedAt,
    lastFinishedAt: previous?.lastFinishedAt || '',
    lastResult: previous?.lastResult || '',
    lastError: previous?.lastError || '',
    nextRunAt: '',
  }
  states[schedule.id] = state
  const persist = () => writeFileAtomic(statePath(), JSON.stringify(states, null, 2))
  persist()

  let error = ''
  let cancelled = false
  let deviceSerial = schedule.deviceSerial
  try {
    deviceSerial = await resolveDevice(schedule.deviceSerial)
    const result = await runSteps(schedule.steps, deviceSerial, {
      onStep: (index) => {
        state.currentStep = index
        persist()
      },
      isCancelled: () => {
        if (!ownLock()) return true
        try {
          const latest = readSchedules().find((item) => item.id === schedule.id)
          return !latest?.enabled || latest.armedAt !== schedule.armedAt
        } catch {
          return false // The file is being replaced; check again next time.
        }
      },
    })
    cancelled = result.cancelled
    error = result.failures
      .map((failure) => `Step ${failure.step} (${failure.command}): ${failure.error}`)
      .join('\n')
  } catch (runError) {
    error = runError instanceof Error ? runError.message : String(runError)
  }

  const finished = new Date()
  state.running = false
  state.currentStep = 0
  state.runCount += 1
  state.lastFinishedAt = finished.toISOString()
  state.lastResult = error ? 'failed' : 'success'
  state.lastError = error
  if (error) state.failureCount += 1
  state.nextRunAt = new Date(finished.getTime() + schedule.intervalSeconds * 1000).toISOString()
  persist()
  appendHistory({
    schedule: schedule.name,
    id: schedule.id,
    device: deviceSerial,
    startedAt,
    finishedAt: state.lastFinishedAt,
    result: cancelled ? 'cancelled' : state.lastResult,
    error,
  })
}

/** Entry point of the background process. Schedules run one at a time. */
export async function runDaemon(): Promise<void> {
  const token = `${process.pid}:${randomUUID()}`
  const ownLock = () => ownsLock(token)
  while (acquireLock(token)) {
    const heartbeat = setInterval(() => {
      if (!ownLock()) return
      const now = new Date()
      try {
        fs.utimesSync(lockPath(), now, now)
      } catch {
        // The loop below notices a lost lock.
      }
    }, HEARTBEAT_MS)

    const states = readStates()
    for (const state of Object.values(states)) state.running = false

    try {
      while (ownLock()) {
        let schedules: Schedule[]
        try {
          schedules = readSchedules()
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 1000))
          continue
        }
        for (const id of Object.keys(states)) {
          if (!schedules.some((schedule) => schedule.id === id)) delete states[id]
        }
        const pending = schedules.filter((schedule) => isPending(schedule, states))
        if (pending.length === 0) break

        const dueAt = (schedule: Schedule) => Date.parse(currentState(schedule, states)?.nextRunAt || '') || 0
        const next = pending.reduce((left, right) => dueAt(right) < dueAt(left) ? right : left)
        if (dueAt(next) <= Date.now()) await runSchedule(next, states, ownLock)
        else await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    } finally {
      clearInterval(heartbeat)
      if (ownLock()) fs.rmSync(lockPath(), { force: true })
    }

    // A schedule saved while the lock was being released saw a live runner and
    // did not start another one, so look once more before exiting.
    const latest = readStates()
    if (!readSchedules().some((schedule) => isPending(schedule, latest))) return
  }
}

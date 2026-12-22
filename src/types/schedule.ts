export type JobStepType = 'console' | 'shell' | 'launch' | 'stop' | 'screenshot'

export interface JobStep {
  type: JobStepType
  /** Console command, adb shell command, or UE command line for `launch`. */
  command: string
  waitSeconds: number
}

export interface Schedule {
  id: string
  name: string
  enabled: boolean
  /** Seconds between the end of one run and the start of the next. */
  intervalSeconds: number
  /** Stop after this many runs. 0 repeats until disabled. */
  maxRuns: number
  /** ADB serial. Empty uses the device selected in the app. */
  deviceSerial: string
  steps: JobStep[]
  createdAt: string
  /** Changes whenever the schedule is re-armed, which resets its run counter. */
  armedAt: string
}

export type ScheduleSaveInput = Partial<Omit<Schedule, 'steps' | 'createdAt' | 'armedAt'>> & {
  steps?: Partial<JobStep>[]
}

export interface ScheduleState {
  armedAt: string
  running: boolean
  currentStep: number
  runCount: number
  failureCount: number
  lastRunAt: string
  lastFinishedAt: string
  lastResult: '' | 'success' | 'failed'
  lastError: string
  nextRunAt: string
}

export interface ScheduleView extends Schedule {
  state: ScheduleState | null
}

export interface ScheduleListResult {
  schedules: ScheduleView[]
  runnerActive: boolean
}

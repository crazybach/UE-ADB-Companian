import { useCallback, useEffect, useState } from 'react'
import type { JobStep, JobStepType, ScheduleSaveInput, ScheduleView } from '../../types/schedule'
import ToolHeader from '../common/ToolHeader'
import tool from '../common/tool.module.css'
import styles from './SchedulerScreen.module.css'

const STEP_LABELS: Record<JobStepType, string> = {
  console: 'Console command',
  shell: 'adb shell',
  launch: 'Launch app',
  stop: 'Stop app',
  screenshot: 'Screenshot',
}

const PLACEHOLDERS: Record<JobStepType, string> = {
  console: 'stat fps',
  shell: 'dumpsys battery',
  launch: 'Optional UE command line, for example -opengl',
  stop: '',
  screenshot: '',
}

type Draft = Required<Pick<ScheduleSaveInput, 'name' | 'enabled' | 'intervalSeconds' | 'maxRuns' | 'deviceSerial'>> & {
  id?: string
  steps: JobStep[]
}

const emptyStep = (): JobStep => ({ type: 'console', command: '', waitSeconds: 0 })
const emptyDraft = (): Draft => ({
  name: '',
  enabled: true,
  intervalSeconds: 300,
  maxRuns: 0,
  deviceSerial: '',
  steps: [emptyStep()],
})

function formatInterval(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600} h`
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60} min`
  return `${seconds} s`
}

const isDone = (schedule: ScheduleView) => schedule.maxRuns > 0 && (schedule.state?.runCount || 0) >= schedule.maxRuns

function describeState(schedule: ScheduleView, runnerActive: boolean): string {
  const { state } = schedule
  if (!schedule.enabled) return 'Paused'
  if (state?.running) return `Running step ${state.currentStep} of ${schedule.steps.length}`
  if (isDone(schedule)) return 'Finished'
  if (!runnerActive) return 'Waiting for the runner'
  if (!state?.nextRunAt) return 'Starting'
  return `Next run ${new Date(state.nextRunAt).toLocaleTimeString()}`
}

export default function SchedulerScreen() {
  const [schedules, setSchedules] = useState<ScheduleView[]>([])
  const [history, setHistory] = useState<ScheduleHistoryEntry[]>([])
  const [runnerActive, setRunnerActive] = useState(false)
  const [devices, setDevices] = useState<AdbDeviceInfo[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirmDelete, setConfirmDelete] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    const result = await window.electronAPI.listSchedules()
    setLoaded(true)
    if (!result.success) {
      setError(result.error)
      return
    }
    setSchedules(result.schedules)
    setHistory(result.history)
    setRunnerActive(result.runnerActive)
  }, [])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), 1500)
    return () => clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    void window.electronAPI.getConnectionStatus().then((status) => setDevices(status.devices))
    return window.electronAPI.onConnectionStatus((status) => setDevices(status.devices))
  }, [])

  const save = async (input: ScheduleSaveInput) => {
    const result = await window.electronAPI.saveSchedule(input)
    setError(result.success ? '' : result.error)
    await refresh()
    return result.success
  }

  const remove = async (id: string) => {
    const result = await window.electronAPI.deleteSchedule(id)
    setError(result.success ? '' : result.error)
    setConfirmDelete('')
    await refresh()
  }

  const updateStep = (index: number, change: Partial<JobStep>) => setDraft((current) => current && {
    ...current,
    steps: current.steps.map((step, stepIndex) => stepIndex === index ? { ...step, ...change } : step),
  })

  if (draft) {
    return (
      <div className={tool.container}>
        <ToolHeader title={draft.id ? 'Edit schedule' : 'New schedule'} />
        <div className={tool.content}>
          {error && <div className={tool.error} role="alert">{error}</div>}
          <div className={styles.settings}>
            <label className={tool.field}>
              <span>Name</span>
              <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} autoFocus />
            </label>
            <label className={tool.field}>
              <span>Repeat every (seconds)</span>
              <input type="number" min={5} value={draft.intervalSeconds} onChange={(event) => setDraft({ ...draft, intervalSeconds: Number(event.target.value) })} />
            </label>
            <label className={tool.field}>
              <span>Runs (0 = no limit)</span>
              <input type="number" min={0} step={1} value={draft.maxRuns} onChange={(event) => setDraft({ ...draft, maxRuns: Number(event.target.value) })} />
            </label>
            <label className={tool.field}>
              <span>Device</span>
              <select value={draft.deviceSerial} onChange={(event) => setDraft({ ...draft, deviceSerial: event.target.value })}>
                <option value="">Selected in the app</option>
                {devices.map((device) => <option key={device.serial} value={device.serial}>{device.serial}</option>)}
                {draft.deviceSerial && !devices.some((device) => device.serial === draft.deviceSerial) && (
                  <option value={draft.deviceSerial}>{draft.deviceSerial} (offline)</option>
                )}
              </select>
            </label>
          </div>
          <table className={styles.table}>
            <thead>
              <tr><th>Step</th><th>Command</th><th>Then wait (s)</th><th /></tr>
            </thead>
            <tbody>
              {draft.steps.map((step, index) => (
                <tr key={index}>
                  <td className={styles.typeCell}>
                    <select value={step.type} aria-label={`Step ${index + 1} type`} onChange={(event) => updateStep(index, { type: event.target.value as JobStepType })}>
                      {Object.entries(STEP_LABELS).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                    </select>
                  </td>
                  <td>
                    <input
                      className={styles.command}
                      value={step.command}
                      aria-label={`Step ${index + 1} command`}
                      placeholder={PLACEHOLDERS[step.type]}
                      disabled={step.type === 'stop' || step.type === 'screenshot'}
                      onChange={(event) => updateStep(index, { command: event.target.value })}
                      spellCheck={false}
                    />
                  </td>
                  <td className={styles.waitCell}>
                    <input type="number" min={0} step={0.5} value={step.waitSeconds} aria-label={`Step ${index + 1} wait seconds`} onChange={(event) => updateStep(index, { waitSeconds: Number(event.target.value) })} />
                  </td>
                  <td className={styles.removeCell}>
                    <button
                      className={tool.secondary}
                      onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, stepIndex) => stepIndex !== index) })}
                      disabled={draft.steps.length === 1}
                      type="button"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className={tool.secondary} onClick={() => setDraft({ ...draft, steps: [...draft.steps, emptyStep()] })} type="button">Add step</button>
        </div>
        <footer className={tool.footer}>
          <span className={tool.status}>Saving starts the first run immediately unless the schedule is paused.</span>
          <button className={tool.secondary} onClick={() => { setDraft(null); setError('') }} type="button">Cancel</button>
          <button
            className={tool.primary}
            onClick={() => void save(draft).then((success) => { if (success) setDraft(null) })}
            type="button"
          >
            Save schedule
          </button>
        </footer>
      </div>
    )
  }

  return (
    <div className={tool.container}>
      <ToolHeader title="Scheduler">
        <span className={styles.runner} data-active={runnerActive}>{runnerActive ? 'Runner active' : 'Runner idle'}</span>
      </ToolHeader>
      <div className={tool.content}>
        {error && <div className={tool.error} role="alert">{error}</div>}
        {loaded && schedules.length === 0 && (
          <div className={styles.empty}>
            <p>No schedules yet. A schedule repeats console commands, adb shell commands, launches or screenshots on the device, and keeps running when this app is closed.</p>
          </div>
        )}
        {schedules.length > 0 && (
          <table className={styles.table}>
            <thead>
              <tr><th>Schedule</th><th>Repeats</th><th>Status</th><th>Last result</th><th /></tr>
            </thead>
            <tbody>
              {schedules.map((schedule) => {
                const done = isDone(schedule)
                return (
                  <tr key={schedule.id}>
                    <td>
                      <strong>{schedule.name}</strong>
                      <small title={schedule.steps.map((step) => step.command || STEP_LABELS[step.type]).join('\n')}>
                        {schedule.steps.map((step) => step.command || STEP_LABELS[step.type]).join(' → ')}
                      </small>
                    </td>
                    <td>
                      {schedule.maxRuns === 1 ? 'Once' : `Every ${formatInterval(schedule.intervalSeconds)}`}
                      <small>{schedule.state?.runCount || 0}{schedule.maxRuns ? ` of ${schedule.maxRuns}` : ''} runs</small>
                    </td>
                    <td>{describeState(schedule, runnerActive)}</td>
                    <td>
                      <span className={styles.result} data-result={schedule.state?.lastResult}>
                        {schedule.state?.lastResult === 'failed' ? 'Failed' : schedule.state?.lastResult ? 'Succeeded' : '–'}
                      </span>
                      {schedule.state?.lastError && <small title={schedule.state.lastError}>{schedule.state.lastError}</small>}
                    </td>
                    <td className={styles.actions}>
                      {confirmDelete === schedule.id ? (
                        <>
                          <button className={tool.danger} onClick={() => void remove(schedule.id)} type="button">Delete schedule</button>
                          <button className={tool.secondary} onClick={() => setConfirmDelete('')} type="button">Keep</button>
                        </>
                      ) : (
                        <>
                          <button className={tool.secondary} onClick={() => void save({ id: schedule.id, enabled: done || !schedule.enabled })} type="button">
                            {done ? 'Run again' : schedule.enabled ? 'Pause' : 'Start'}
                          </button>
                          <button className={tool.secondary} onClick={() => { setError(''); setDraft({ ...schedule }) }} type="button">Edit</button>
                          <button className={tool.danger} onClick={() => setConfirmDelete(schedule.id)} type="button">Delete</button>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {history.length > 0 && (
          <>
            <h2 className={styles.subtitle}>Recent runs</h2>
            <table className={styles.table}>
              <tbody>
                {history.map((entry, index) => (
                  <tr key={`${entry.startedAt}-${index}`}>
                    <td className={styles.timeCell}>{new Date(entry.startedAt).toLocaleString()}</td>
                    <td>{entry.schedule}</td>
                    <td>{entry.device || 'No device'}</td>
                    <td>
                      <span className={styles.result} data-result={entry.result}>{entry.result}</span>
                      {entry.error && <small title={entry.error}>{entry.error}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
      <footer className={tool.footer}>
        <button className={tool.primary} onClick={() => { setError(''); setDraft(emptyDraft()) }} type="button">New schedule</button>
      </footer>
    </div>
  )
}

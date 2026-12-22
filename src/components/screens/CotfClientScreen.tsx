import { useEffect, useState } from 'react'
import { useProfileForm } from '../../hooks/use-profiles'
import { buildCotfClientParams, formatCotfClientCommand } from '../../services/cotf-client'
import PathInput from '../common/PathInput'
import ResultBlock from '../common/ResultBlock'
import ToolHeader from '../common/ToolHeader'
import ActivityPicker from '../dialogs/ActivityPicker'
import styles from '../common/tool.module.css'

const FIELDS = ['activity', 'androidProject', 'fileHostIp'] as const

export default function CotfClientScreen() {
  const form = useProfileForm(FIELDS)
  const { values, setValue } = form
  const [launching, setLaunching] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [deviceSerial, setDeviceSerial] = useState<string | null>(null)

  useEffect(() => {
    void window.electronAPI.getConnectionStatus().then((status) => setDeviceSerial(status.device))
    return window.electronAPI.onConnectionStatus((status) => setDeviceSerial(status.device))
  }, [])

  const options = { activity: values.activity, project: values.androidProject, filehostip: values.fileHostIp }

  const handleLaunch = async () => {
    setLaunching(true)
    setError('')
    setMessage('')
    try {
      const result = await window.electronAPI.launchActivity(options.activity, buildCotfClientParams(options))
      if (result.success) setMessage('COTF client launched.')
      else setError(result.error || 'Failed to launch COTF client.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to launch COTF client.')
    } finally {
      setLaunching(false)
    }
  }

  return (
    <div className={styles.container}>
      <ToolHeader title="COTF Client" form={form} />
      <div className={styles.content}>
        {error && <div className={styles.error} role="alert">{error}</div>}
        <div className={styles.field}>
          <label htmlFor="cotf-activity">Activity</label>
          <div className={styles.inline}>
            <PathInput id="cotf-activity" value={values.activity} onChange={(value) => setValue('activity', value)} />
            <button className={styles.secondary} onClick={() => setPickerOpen(true)} type="button">Choose</button>
          </div>
        </div>
        <label className={styles.field}>
          <span>Project path on device</span>
          <PathInput value={values.androidProject} onChange={(value) => setValue('androidProject', value)} />
        </label>
        <label className={styles.field}>
          <span>File host IP</span>
          <PathInput value={values.fileHostIp} onChange={(value) => setValue('fileHostIp', value)} />
        </label>
        <ResultBlock label="Command" value={formatCotfClientCommand(options, deviceSerial)} />
      </div>
      <footer className={styles.footer}>
        <span className={styles.status} role="status">{message}</span>
        <button className={styles.primary} onClick={() => void handleLaunch()} disabled={launching || !form.loaded} type="button">
          {launching ? 'Launching...' : 'Launch client'}
        </button>
      </footer>
      {pickerOpen && (
        <ActivityPicker
          onSelect={(activity) => {
            setValue('activity', activity)
            setPickerOpen(false)
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  )
}

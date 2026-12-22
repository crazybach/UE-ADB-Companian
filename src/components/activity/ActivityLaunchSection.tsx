import { useCallback, useState } from 'react'
import { useProfileForm } from '../../hooks/use-profiles'
import ActivityPicker from '../dialogs/ActivityPicker'
import LaunchParameterDialog from './LaunchParameterDialog'
import styles from './ActivityLaunchSection.module.css'

interface ActivityLaunchSectionProps {
  onStatus: (message: string, failed?: boolean) => void
}

const FIELDS = ['activity'] as const

export default function ActivityLaunchSection({ onStatus }: ActivityLaunchSectionProps) {
  const form = useProfileForm(FIELDS)
  const { setValue } = form
  const activity = form.values.activity
  const [showParams, setShowParams] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)

  const launch = useCallback(async (target: string, params: string) => {
    if (!target.trim()) return
    onStatus(`Launching ${target}...`)
    try {
      const result = await window.electronAPI.launchActivity(target, params)
      if (result.success) onStatus(`Launched ${target}`)
      else onStatus(result.error || 'Launch failed.', true)
    } catch (error) {
      onStatus(error instanceof Error ? error.message : 'Launch failed.', true)
    }
  }, [onStatus])

  return (
    <div className={styles.row}>
      <label className={styles.label} htmlFor="launch-activity">Activity</label>
      <input
        id="launch-activity"
        type="text"
        className={styles.input}
        value={activity}
        onChange={(event) => setValue('activity', event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void launch(activity, '')
        }}
        placeholder="com.example/.MainActivity"
        spellCheck={false}
      />
      <button className={styles.btnSecondary} onClick={() => setPickerOpen(true)} type="button">
        Choose
      </button>
      <button className={styles.btnSecondary} onClick={() => setShowParams(true)} type="button">
        Advanced
      </button>
      <button className={styles.btn} onClick={() => void launch(activity, '')} type="button">
        Launch
      </button>

      {pickerOpen && (
        <ActivityPicker
          onSelect={(selected) => {
            setValue('activity', selected)
            setPickerOpen(false)
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
      {showParams && (
        <LaunchParameterDialog
          activityName={activity}
          onLaunch={(target, params) => {
            setValue('activity', target)
            setShowParams(false)
            void launch(target, params)
          }}
          onCancel={() => setShowParams(false)}
        />
      )}
    </div>
  )
}

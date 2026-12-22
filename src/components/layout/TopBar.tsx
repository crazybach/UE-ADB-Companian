import { useCallback, useState } from 'react'
import { useAppStore } from '../../stores/app-store'
import ProfileSelect from '../common/ProfileSelect'
import styles from './TopBar.module.css'

const STATUS_LABELS = {
  connected: 'Connected',
  connecting: 'Connecting',
  disconnected: 'No device',
} as const

/** Shared context for every tool: which environment and which device. */
export default function TopBar() {
  const connectionStatus = useAppStore((s) => s.connectionStatus)
  const connectedDevice = useAppStore((s) => s.connectedDevice)
  const availableDevices = useAppStore((s) => s.availableDevices)
  const [switching, setSwitching] = useState(false)

  const handleDeviceChange = useCallback(async (serial: string) => {
    if (!serial || serial === connectedDevice) return
    setSwitching(true)
    try {
      await window.electronAPI.selectDevice(serial)
    } finally {
      setSwitching(false)
    }
  }, [connectedDevice])

  return (
    <header className={styles.bar}>
      <span className={styles.title}>UE Console</span>
      <ProfileSelect />
      <label className={styles.device}>
        <span>Device</span>
        <select
          value={connectedDevice || ''}
          onChange={(event) => void handleDeviceChange(event.target.value)}
          disabled={switching || availableDevices.length === 0}
          title="ADB target used by every tool window"
        >
          {!connectedDevice && <option value="">No device</option>}
          {availableDevices.map((device) => (
            <option key={device.serial} value={device.serial} disabled={device.state !== 'device'}>
              {device.serial}{device.state === 'device' ? '' : ` (${device.state})`}
            </option>
          ))}
        </select>
      </label>
      <span className={styles.status} data-status={connectionStatus}>
        {STATUS_LABELS[connectionStatus]}
      </span>
      {connectionStatus === 'disconnected' && (
        <button className={styles.connect} onClick={() => void window.electronAPI.connect()} type="button">
          Connect
        </button>
      )}
    </header>
  )
}

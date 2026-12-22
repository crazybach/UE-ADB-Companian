import { useCallback, useState } from 'react'
import { useLogStore } from '../../stores/log-store'
import ActivityLaunchSection from '../activity/ActivityLaunchSection'
import CommandSection from '../command/CommandSection'
import FilterSection from '../log/FilterSection'
import LogDisplay from '../log/LogDisplay'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import styles from './MainLayout.module.css'

export default function MainLayout() {
  const logCount = useLogStore((s) => s.rawLines.length)
  const visibleCount = useLogStore((s) => s.filteredLines.length)
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null)

  const report = useCallback((text: string, failed = false) => setMessage({ text, failed }), [])

  const handleSendCommand = useCallback(async (command: string) => {
    try {
      const result = await window.electronAPI.sendCommand(command)
      if (result.success) report(`Sent: ${command}`)
      else report(result.error || `Failed to send: ${command}`, true)
    } catch (error) {
      report(error instanceof Error ? error.message : `Failed to send: ${command}`, true)
    }
  }, [report])

  return (
    <div className={styles.shell}>
      <TopBar />
      <div className={styles.body}>
        <Sidebar />
        <main className={styles.content}>
          <div className={styles.inputArea}>
            <ActivityLaunchSection onStatus={report} />
            <CommandSection onSend={handleSendCommand} />
          </div>
          <FilterSection />
          <LogDisplay />
          <footer className={styles.statusBar}>
            <span className={message?.failed ? styles.failed : styles.message} title={message?.text} role="status">
              {message?.text || 'Ready'}
            </span>
            <span>
              {visibleCount === logCount
                ? `${logCount.toLocaleString()} log lines`
                : `${visibleCount.toLocaleString()} of ${logCount.toLocaleString()} log lines`}
            </span>
          </footer>
        </main>
      </div>
    </div>
  )
}

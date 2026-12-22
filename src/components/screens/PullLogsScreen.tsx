import { useState } from 'react'
import { useProfileForm } from '../../hooks/use-profiles'
import PathInput from '../common/PathInput'
import ResultBlock from '../common/ResultBlock'
import ToolHeader from '../common/ToolHeader'
import styles from '../common/tool.module.css'

const FIELDS = ['androidSavedPath', 'pullDestinationDir'] as const

export default function PullLogsScreen() {
  const form = useProfileForm(FIELDS)
  const { values, setValue } = form
  const [pulling, setPulling] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<PullLogsResult['data']>()

  const handlePull = async () => {
    setPulling(true)
    setError('')
    setResult(undefined)
    try {
      const response = await window.electronAPI.pullLogs({
        androidSavedPath: values.androidSavedPath,
        destinationDir: values.pullDestinationDir,
      })
      setResult(response.data)
      if (!response.success) setError(response.error || 'Failed to pull logs.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pull logs.')
    } finally {
      setPulling(false)
    }
  }

  const output = [
    result?.stdout,
    result?.stderr,
    result?.explorerError && `Explorer: ${result.explorerError}`,
  ].filter(Boolean).join('\n')

  return (
    <div className={styles.container}>
      <ToolHeader title="Pull Logs" form={form} />
      <div className={styles.content}>
        {error && <div className={styles.error} role="alert">{error}</div>}
        <label className={styles.field}>
          <span>Saved folder on device</span>
          <PathInput value={values.androidSavedPath} onChange={(value) => setValue('androidSavedPath', value)} />
        </label>
        <label className={styles.field}>
          <span>Destination folder</span>
          <PathInput picker="directory" value={values.pullDestinationDir} onChange={(value) => setValue('pullDestinationDir', value)} />
        </label>
        <ResultBlock label="Destination" value={result?.destinationPath} />
        <ResultBlock label="Command" value={result?.command} />
        <ResultBlock label="Output" value={output} />
      </div>
      <footer className={styles.footer}>
        <button className={styles.primary} onClick={() => void handlePull()} disabled={pulling || !form.loaded} type="button">
          {pulling ? 'Pulling...' : 'Pull logs'}
        </button>
      </footer>
    </div>
  )
}

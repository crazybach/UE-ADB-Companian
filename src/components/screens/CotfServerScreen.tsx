import { useState } from 'react'
import { useProfileForm } from '../../hooks/use-profiles'
import PathInput from '../common/PathInput'
import ResultBlock from '../common/ResultBlock'
import ToolHeader from '../common/ToolHeader'
import styles from '../common/tool.module.css'

const FIELDS = ['editorCommandLineExe', 'projectPath', 'cotfLogDir', 'cotfArgs'] as const

export default function CotfServerScreen() {
  const form = useProfileForm(FIELDS)
  const { values, setValue } = form
  const [launching, setLaunching] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<CotfLaunchResult['data']>()

  const handleLaunch = async () => {
    setLaunching(true)
    setError('')
    setResult(undefined)
    try {
      const response = await window.electronAPI.launchCotfServer({
        ueCmdBinary: values.editorCommandLineExe,
        projectPath: values.projectPath,
        abslogDir: values.cotfLogDir,
        fixedArgs: values.cotfArgs,
      })
      if (response.success) setResult(response.data)
      else setError(response.error || 'Failed to launch COTF server.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to launch COTF server.')
    } finally {
      setLaunching(false)
    }
  }

  return (
    <div className={styles.container}>
      <ToolHeader title="COTF Server" form={form} />
      <div className={styles.content}>
        {error && <div className={styles.error} role="alert">{error}</div>}
        <label className={styles.field}>
          <span>Editor command line EXE</span>
          <PathInput picker="exe" value={values.editorCommandLineExe} onChange={(value) => setValue('editorCommandLineExe', value)} />
        </label>
        <label className={styles.field}>
          <span>Project</span>
          <PathInput picker="uproject" value={values.projectPath} onChange={(value) => setValue('projectPath', value)} />
        </label>
        <label className={styles.field}>
          <span>Log folder</span>
          <PathInput picker="directory" value={values.cotfLogDir} onChange={(value) => setValue('cotfLogDir', value)} />
        </label>
        <label className={styles.field}>
          <span>Arguments</span>
          <textarea
            className={styles.textarea}
            value={values.cotfArgs}
            onChange={(event) => setValue('cotfArgs', event.target.value)}
            spellCheck={false}
          />
        </label>
        <ResultBlock label="Log" value={result?.abslogPath} />
        <ResultBlock label="Launcher" value={result?.launcherPath} />
        <ResultBlock label="Command" value={result?.command} />
      </div>
      <footer className={styles.footer}>
        <button className={styles.primary} onClick={() => void handleLaunch()} disabled={launching || !form.loaded} type="button">
          {launching ? 'Launching...' : 'Launch server'}
        </button>
      </footer>
    </div>
  )
}

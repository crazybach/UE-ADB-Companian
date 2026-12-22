import { useState, type ReactNode } from 'react'
import type { ProfileForm } from '../../hooks/use-profiles'
import ProfileSelect from './ProfileSelect'
import styles from './common.module.css'

interface ToolHeaderProps {
  title: string
  /** Shows the profile switcher and save/reset actions for prefilled fields. */
  form?: Pick<ProfileForm, 'modified' | 'profileName' | 'reset' | 'saveToProfile'>
  children?: ReactNode
}

export default function ToolHeader({ title, form, children }: ToolHeaderProps) {
  const [error, setError] = useState('')

  return (
    <header className={styles.toolHeader}>
      <h1 className={styles.toolTitle}>{title}</h1>
      {children}
      <span className={styles.spacer} />
      {error && <span className={styles.headerError} title={error}>{error}</span>}
      {form?.modified && (
        <>
          <button className={styles.ghostButton} onClick={() => { setError(''); form.reset() }} type="button">
            Reset
          </button>
          <button
            className={styles.ghostButton}
            onClick={async () => setError(await form.saveToProfile() || '')}
            title="These text boxes differ from the profile. Save them as the new defaults."
            type="button"
          >
            Save to {form.profileName}
          </button>
        </>
      )}
      {form && <ProfileSelect />}
    </header>
  )
}

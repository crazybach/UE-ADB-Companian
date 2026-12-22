import type { ProfilePicker } from '../../types/profile'
import styles from './common.module.css'

interface PathInputProps {
  id?: string
  value: string
  onChange: (value: string) => void
  picker?: ProfilePicker
  placeholder?: string
  disabled?: boolean
}

/** Text box with an optional native file or folder chooser. */
export default function PathInput({ id, value, onChange, picker, placeholder, disabled }: PathInputProps) {
  const browse = async () => {
    if (!picker) return
    const result = await window.electronAPI.selectPath(picker, value)
    if (!result.canceled && result.path) onChange(result.path)
  }

  return (
    <div className={styles.pathInput}>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        spellCheck={false}
      />
      {picker && (
        <button className={styles.ghostButton} onClick={() => void browse()} disabled={disabled} type="button">
          Browse
        </button>
      )}
    </div>
  )
}

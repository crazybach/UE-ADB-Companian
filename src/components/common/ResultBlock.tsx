import styles from './tool.module.css'

export default function ResultBlock({ label, value }: { label: string; value?: string }) {
  if (!value) return null
  return (
    <div className={styles.result}>
      <span>{label}</span>
      <pre>{value}</pre>
    </div>
  )
}

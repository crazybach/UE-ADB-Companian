import { useProfiles } from '../../hooks/use-profiles'
import styles from './common.module.css'

export default function ProfileSelect() {
  const { profiles, activeProfileId } = useProfiles()
  return (
    <label className={styles.profileSelect} title="Active environment profile. Shared by every tool window.">
      <span>Profile</span>
      <select
        value={activeProfileId}
        onChange={(event) => void window.electronAPI.activateProfile(event.target.value)}
        disabled={profiles.length === 0}
      >
        {profiles.map((profile) => (
          <option key={profile.id} value={profile.id}>{profile.name}</option>
        ))}
      </select>
    </label>
  )
}

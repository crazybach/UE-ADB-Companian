import { useState } from 'react'
import ActivitySelectDialog from './ActivitySelectDialog'
import PackageSelectDialog from './PackageSelectDialog'

interface ActivityPickerProps {
  onSelect: (activity: string) => void
  onClose: () => void
}

/** Chooses an installed package, then one of its activities. */
export default function ActivityPicker({ onSelect, onClose }: ActivityPickerProps) {
  const [packageName, setPackageName] = useState('')
  return packageName
    ? <ActivitySelectDialog packageName={packageName} onSelect={onSelect} onClose={onClose} />
    : <PackageSelectDialog onSelect={setPackageName} onClose={onClose} />
}

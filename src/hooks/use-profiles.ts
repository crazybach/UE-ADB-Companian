import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import type { EnvProfile, ProfileField, ProfileState } from '../types/profile'

interface ProfileStore extends ProfileState {
  loaded: boolean
}

const useProfileStore = create<ProfileStore>(() => ({ profiles: [], activeProfileId: '', loaded: false }))

let started = false

function startProfileSync(): void {
  if (started) return
  started = true
  const apply = (state: ProfileState) => useProfileStore.setState({ ...state, loaded: true })
  window.electronAPI.onProfilesChanged(apply)
  window.electronAPI.loadProfiles().then(apply).catch(() => {
    started = false
  })
}

export function useProfiles() {
  const state = useProfileStore()
  useEffect(startProfileSync, [])
  const active = useMemo(
    () => state.profiles.find((profile) => profile.id === state.activeProfileId) || null,
    [state.activeProfileId, state.profiles],
  )
  return { ...state, active }
}

function pick<K extends ProfileField>(profile: EnvProfile, fields: readonly K[]): Record<K, string> {
  return Object.fromEntries(fields.map((field) => [field, profile[field]])) as Record<K, string>
}

export interface ProfileForm<K extends ProfileField = ProfileField> {
  values: Record<K, string>
  loaded: boolean
  /** True when a text box differs from the active profile. */
  modified: boolean
  profileName: string
  setValue: (field: K, value: string) => void
  reset: () => void
  saveToProfile: () => Promise<string | null>
}

/**
 * Text boxes prefilled from the active profile. Edits stay local to the window
 * until they are explicitly saved. Switching profiles refills every field;
 * editing the same profile elsewhere only refills fields left untouched here.
 */
export function useProfileForm<K extends ProfileField>(fields: readonly K[]): ProfileForm<K> {
  const { active, loaded } = useProfiles()
  const fieldsRef = useRef(fields)
  const baselineRef = useRef<{ id: string; values: Record<K, string> } | null>(null)
  const [values, setValues] = useState<Record<K, string>>(
    () => Object.fromEntries(fields.map((field) => [field, ''])) as Record<K, string>,
  )

  useEffect(() => {
    if (!active) return
    const next = pick(active, fieldsRef.current)
    const previous = baselineRef.current
    baselineRef.current = { id: active.id, values: next }
    if (!previous || previous.id !== active.id) {
      setValues(next)
      return
    }
    setValues((current) => Object.fromEntries(fieldsRef.current.map((field) => [
      field,
      current[field] === previous.values[field] ? next[field] : current[field],
    ])) as Record<K, string>)
  }, [active])

  const setValue = useCallback((field: K, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
  }, [])

  const reset = useCallback(() => {
    if (active) setValues(pick(active, fieldsRef.current))
  }, [active])

  const saveToProfile = useCallback(async () => {
    if (!active) return 'No profile is loaded.'
    const result = await window.electronAPI.saveProfile({ id: active.id, ...values } as Partial<EnvProfile>)
    if (!result.success) return result.error
    setValues(pick(result.profile, fieldsRef.current))
    return null
  }, [active, values])

  return {
    values,
    // The first render after loading still holds blanks; wait for the prefill.
    loaded: loaded && baselineRef.current !== null,
    modified: Boolean(active) && baselineRef.current !== null && fields.some((field) => values[field].trim() !== active?.[field]),
    profileName: active?.name || '',
    setValue,
    reset,
    saveToProfile,
  }
}

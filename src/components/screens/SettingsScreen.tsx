import { useCallback, useEffect, useMemo, useState } from 'react'
import { useProfiles } from '../../hooks/use-profiles'
import { deriveAndroidFields, projectNameFromPath } from '../../services/profiles'
import { PROFILE_FIELD_GROUPS, PROFILE_FIELDS, type EnvProfile, type ProfileField } from '../../types/profile'
import PathInput from '../common/PathInput'
import AiSettings from '../settings/AiSettings'
import tool from '../common/tool.module.css'
import styles from './SettingsScreen.module.css'

function hasChanges(draft: EnvProfile, saved: EnvProfile): boolean {
  return draft.name.trim() !== saved.name
    || PROFILE_FIELDS.some((field) => draft[field].trim() !== saved[field])
}

export default function SettingsScreen() {
  const { profiles, activeProfileId, loaded } = useProfiles()
  const [page, setPage] = useState<'profiles' | 'ai'>('profiles')
  const [selectedId, setSelectedId] = useState('')
  // Unsaved edits are kept per profile, so switching the list never loses them.
  const [drafts, setDrafts] = useState<Record<string, EnvProfile>>({})
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; failed: boolean }>({ text: '', failed: false })
  const [confirmDelete, setConfirmDelete] = useState(false)

  const saved = profiles.find((profile) => profile.id === selectedId)
    || profiles.find((profile) => profile.id === activeProfileId)
  const draft = saved ? drafts[saved.id] || saved : null
  const modified = Boolean(saved && draft && hasChanges(draft, saved))
  const unsavedIds = useMemo(() => new Set(profiles
    .filter((profile) => drafts[profile.id] && hasChanges(drafts[profile.id], profile))
    .map((profile) => profile.id)), [drafts, profiles])

  useEffect(() => setConfirmDelete(false), [selectedId, page])

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsavedIds.size === 0 || document.body.dataset.discard) return
      // Electron cancels the close silently, so say why and let a second close through.
      event.preventDefault()
      document.body.dataset.discard = 'true'
      setPage('profiles')
      setSelectedId([...unsavedIds][0])
      setStatus({ text: 'You have unsaved changes. Save them, or close again to discard.', failed: true })
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsavedIds])

  const update = useCallback((fields: Partial<EnvProfile>) => {
    if (!draft) return
    delete document.body.dataset.discard
    setDrafts((current) => ({ ...current, [draft.id]: { ...(current[draft.id] || draft), ...fields } }))
    setStatus({ text: '', failed: false })
  }, [draft])

  const run = useCallback(async (action: () => Promise<string>) => {
    setBusy(true)
    try {
      setStatus({ text: await action(), failed: false })
    } catch (error) {
      setStatus({ text: error instanceof Error ? error.message : String(error), failed: true })
    } finally {
      setBusy(false)
    }
  }, [])

  const uniqueName = (base: string) => {
    const names = new Set(profiles.map((profile) => profile.name.toLowerCase()))
    let name = base
    for (let index = 2; names.has(name.toLowerCase()); index += 1) name = `${base} ${index}`
    return name
  }

  const create = (source: Partial<EnvProfile>, name: string) => run(async () => {
    const { id: _id, ...fields } = source
    const result = await window.electronAPI.saveProfile({ ...fields, name: uniqueName(name) })
    if (!result.success) throw new Error(result.error)
    setSelectedId(result.profile.id)
    return `Created ${result.profile.name}. Set its working path, then detect the paths.`
  })

  const save = () => run(async () => {
    if (!draft) return ''
    const result = await window.electronAPI.saveProfile(draft)
    if (!result.success) throw new Error(result.error)
    setDrafts(({ [draft.id]: _saved, ...rest }) => rest)
    return `Saved ${result.profile.name}.`
  })

  const remove = () => run(async () => {
    if (!saved) return ''
    const result = await window.electronAPI.deleteProfile(saved.id)
    if (!result.success) throw new Error(result.error)
    setDrafts(({ [saved.id]: _deleted, ...rest }) => rest)
    setSelectedId('')
    setConfirmDelete(false)
    return `Deleted ${saved.name}.`
  })

  const activate = () => run(async () => {
    if (!saved) return ''
    const result = await window.electronAPI.activateProfile(saved.id)
    if (!result.success) throw new Error(result.error)
    return `${saved.name} is now the active profile.`
  })

  const detect = () => run(async () => {
    if (!draft) return ''
    const result = await window.electronAPI.detectWorkspace(draft.workspaceRoot)
    if (!result.success) throw new Error(result.error)
    update(result.fields)
    const missing = (['projectPath', 'editorExe', 'editorCommandLineExe'] as const).filter((field) => !result.fields[field])
    if (missing.length === 0) return 'Found the project and editor. Review, then save.'
    const labels = PROFILE_FIELD_GROUPS[0].fields
      .filter((definition) => (missing as ProfileField[]).includes(definition.field))
      .map((definition) => definition.label)
    throw new Error(`Not found below this folder: ${labels.join(', ')}.`)
  })

  const fillFromPackage = () => {
    if (!draft?.packageName.trim()) return
    update(deriveAndroidFields(draft.packageName.trim(), projectNameFromPath(draft.projectPath)))
    setStatus({ text: 'Filled the Android paths from the package name. Review, then save.', failed: false })
  }

  return (
    <div className={styles.shell}>
      <nav className={styles.nav} aria-label="Settings">
        <h1>Settings</h1>
        <h2>Environment profiles</h2>
        {profiles.map((profile) => (
          <button
            key={profile.id}
            className={page === 'profiles' && profile.id === saved?.id ? styles.selected : styles.navItem}
            onClick={() => { setPage('profiles'); setSelectedId(profile.id); setStatus({ text: '', failed: false }) }}
            type="button"
          >
            <span>{unsavedIds.has(profile.id) ? `${profile.name} *` : profile.name}</span>
            {profile.id === activeProfileId && <em>Active</em>}
          </button>
        ))}
        <button className={styles.navItem} onClick={() => { setPage('profiles'); void create({}, 'New profile') }} disabled={busy || !loaded} type="button">
          <span>+ New profile</span>
        </button>
        <h2>Automation</h2>
        <button className={page === 'ai' ? styles.selected : styles.navItem} onClick={() => setPage('ai')} type="button">
          <span>AI integration</span>
        </button>
      </nav>

      {page === 'ai' && <AiSettings />}

      {page === 'profiles' && draft && saved && (
        <div className={styles.panel}>
          <header className={styles.profileHeader}>
            <input
              className={styles.name}
              value={draft.name}
              onChange={(event) => update({ name: event.target.value })}
              aria-label="Profile name"
              spellCheck={false}
            />
            <button className={tool.secondary} onClick={() => void create(draft, `${saved.name} copy`)} disabled={busy} type="button">Duplicate</button>
            {confirmDelete ? (
              <>
                <button className={tool.danger} onClick={() => void remove()} disabled={busy} type="button">Delete {saved.name}</button>
                <button className={tool.secondary} onClick={() => setConfirmDelete(false)} type="button">Keep</button>
              </>
            ) : (
              <button
                className={tool.danger}
                onClick={() => setConfirmDelete(true)}
                disabled={busy || profiles.length < 2}
                title={profiles.length < 2 ? 'At least one profile is required' : undefined}
                type="button"
              >
                Delete
              </button>
            )}
          </header>

          <div className={tool.content}>
            {PROFILE_FIELD_GROUPS.map((group) => (
              <section className={styles.group} key={group.title}>
                <div className={styles.groupHeader}>
                  <div>
                    <h3>{group.title}</h3>
                    <p>{group.description}</p>
                  </div>
                  {group.title === 'Workspace' && (
                    <button className={tool.secondary} onClick={() => void detect()} disabled={busy || !draft.workspaceRoot.trim()} type="button">
                      Detect from working path
                    </button>
                  )}
                  {group.title === 'Android app' && (
                    <button className={tool.secondary} onClick={fillFromPackage} disabled={!draft.packageName.trim()} type="button">
                      Fill from package name
                    </button>
                  )}
                </div>
                {group.fields.map(({ field, label, hint, picker, multiline }) => (
                  <div className={styles.row} key={field}>
                    <label htmlFor={field}>{label}</label>
                    <div>
                      {multiline ? (
                        <textarea
                          id={field}
                          className={tool.textarea}
                          value={draft[field]}
                          onChange={(event) => update({ [field]: event.target.value })}
                          spellCheck={false}
                        />
                      ) : (
                        <PathInput id={field} picker={picker} value={draft[field]} onChange={(value) => update({ [field]: value })} />
                      )}
                      {hint && <small>{hint}</small>}
                    </div>
                  </div>
                ))}
              </section>
            ))}
          </div>

          <footer className={tool.footer}>
            <span className={status.failed ? styles.failed : tool.status} role="status" title={status.text}>
              {status.text || (modified ? 'Unsaved changes' : '')}
            </span>
            {saved.id !== activeProfileId && (
              <button className={tool.secondary} onClick={() => void activate()} disabled={busy || modified} title={modified ? 'Save the changes first' : undefined} type="button">
                Use this profile
              </button>
            )}
            <button className={tool.primary} onClick={() => void save()} disabled={busy || !modified} type="button">Save</button>
          </footer>
        </div>
      )}
    </div>
  )
}

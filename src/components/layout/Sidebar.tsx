import { useState } from 'react'
import { TOOL_WINDOWS, type ToolWindowKey } from '../../types/tool-windows'
import Icon, { type IconName } from '../common/Icon'
import styles from './Sidebar.module.css'

interface NavItem {
  key: ToolWindowKey
  icon: IconName
  label?: string
}

const GROUPS: { title: string; items: NavItem[]; collapsed?: boolean }[] = [
  {
    title: 'Run',
    items: [
      { key: 'palette-2', icon: 'terminal', label: 'Command Palette' },
      { key: 'asset-preview', icon: 'eye' },
      { key: 'auto-test', icon: 'play' },
      { key: 'scheduler', icon: 'clock' },
    ],
  },
  {
    title: 'Device',
    items: [
      { key: 'capture', icon: 'camera' },
      { key: 'pull-logs', icon: 'download' },
    ],
  },
  {
    title: 'Cook on the fly',
    items: [
      { key: 'cotf-server', icon: 'server' },
      { key: 'cotf-client', icon: 'phone' },
    ],
  },
  {
    title: 'Analyze',
    items: [
      { key: 'pso-dump', icon: 'layers' },
      { key: 'niagara-debugger', icon: 'spark' },
      { key: 'texture-memory', icon: 'image' },
      { key: 'static-mesh-memory', icon: 'box' },
      { key: 'skeletal-mesh-memory', icon: 'bone' },
      { key: 'static-mesh-component-memory', icon: 'grid', label: 'Mesh Components' },
    ],
  },
  {
    title: 'Legacy',
    collapsed: true,
    items: [
      { key: 'palette', icon: 'archive', label: 'Command Palette 1' },
      { key: 'preview', icon: 'archive' },
      { key: 'remote-command', icon: 'archive' },
    ],
  },
]

const open = (key: ToolWindowKey) => void window.electronAPI.openWindow(key)

export default function Sidebar() {
  const [legacyOpen, setLegacyOpen] = useState(false)

  return (
    <nav className={styles.sidebar} aria-label="Tools">
      <div className={styles.groups}>
        {GROUPS.map((group) => {
          const visible = !group.collapsed || legacyOpen
          return (
            <section key={group.title}>
              {group.collapsed ? (
                <button
                  className={`${styles.groupTitle} ${styles.groupToggle}`}
                  onClick={() => setLegacyOpen((value) => !value)}
                  aria-expanded={visible}
                  type="button"
                >
                  {group.title}
                  <span className={visible ? styles.chevronOpen : styles.chevron}><Icon name="chevron" /></span>
                </button>
              ) : <h2 className={styles.groupTitle}>{group.title}</h2>}
              {visible && group.items.map((item) => (
                <button key={item.key} className={styles.item} onClick={() => open(item.key)} type="button">
                  <Icon name={item.icon} />
                  <span>{item.label || TOOL_WINDOWS[item.key].title}</span>
                </button>
              ))}
            </section>
          )
        })}
      </div>
      <button className={`${styles.item} ${styles.settings}`} onClick={() => open('settings')} type="button">
        <Icon name="settings" />
        <span>Settings</span>
      </button>
    </nav>
  )
}

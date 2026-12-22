import { create } from 'zustand'
import { DEFAULT_ADVANCED_LAUNCH_CONFIG, type AppConfig } from '../types/config'
import { DEFAULT_COLUMNS } from '../types/log'

type ConnectionStatus = 'disconnected' | 'connecting' | 'connected'

export interface AdbDeviceInfo {
  serial: string
  state: string
}

interface AppStore {
  // Connection status
  connectionStatus: ConnectionStatus
  connectedDevice: string | null
  availableDevices: AdbDeviceInfo[]
  logcatRunning: boolean

  // Config
  config: AppConfig
  configLoaded: boolean

  // Command history
  commandHistory: string[]

  // Actions
  setConnectionStatus: (
    status: ConnectionStatus,
    device?: string | null,
    devices?: AdbDeviceInfo[],
  ) => void
  setLogcatRunning: (v: boolean) => void
  setConfig: (config: Partial<AppConfig>) => void
  setConfigLoaded: (v: boolean) => void
  addCommandToHistory: (cmd: string) => void
}

export const useAppStore = create<AppStore>((set, get) => ({
  connectionStatus: 'disconnected',
  connectedDevice: null,
  availableDevices: [],
  logcatRunning: false,
  configLoaded: false,
  config: {
    columns: DEFAULT_COLUMNS,
    logLevels: {},
    processFilter: false,
    scrollLock: false,
    launchParameters: [],
    advancedLaunch: DEFAULT_ADVANCED_LAUNCH_CONFIG,
  },
  commandHistory: [],

  setConnectionStatus: (status, device = null, devices) =>
    set((state) => ({
      connectionStatus: status,
      connectedDevice: device,
      availableDevices: devices ?? state.availableDevices,
    })),
  setLogcatRunning: (v) => set({ logcatRunning: v }),

  setConfig: (partial) =>
    set((state) => ({
      config: { ...state.config, ...partial },
    })),

  setConfigLoaded: (v) => set({ configLoaded: v }),

  addCommandToHistory: (cmd) => {
    const history = get().commandHistory
    // Remove duplicate if exists
    const filtered = history.filter((h) => h !== cmd)
    // Add to front, cap at 30
    set({ commandHistory: [cmd, ...filtered].slice(0, 30) })
  },
}))

export interface ToolWindowDefinition {
  title: string
  route: string
  width: number
  height: number
}

/** Every secondary window. The main process and the sidebar share this list. */
export const TOOL_WINDOWS = {
  'palette-2': { title: 'Command Palette 2', route: '/palette-2', width: 1080, height: 760 },
  'auto-test': { title: 'Auto Test', route: '/auto-test', width: 980, height: 740 },
  scheduler: { title: 'Scheduler', route: '/scheduler', width: 1060, height: 740 },
  'asset-preview': { title: 'Asset Preview', route: '/asset-preview', width: 720, height: 1000 },
  capture: { title: 'Screen Capture', route: '/capture', width: 900, height: 660 },
  'pull-logs': { title: 'Pull Logs', route: '/pull-logs', width: 820, height: 520 },
  'cotf-server': { title: 'COTF Server', route: '/cotf-server', width: 860, height: 600 },
  'cotf-client': { title: 'COTF Client', route: '/cotf-client', width: 860, height: 640 },
  'pso-dump': { title: 'PSO Dump', route: '/pso-dump', width: 1260, height: 800 },
  'niagara-debugger': { title: 'Niagara Debugger', route: '/niagara-debugger', width: 960, height: 800 },
  'texture-memory': { title: 'Texture Memory', route: '/texture-memory', width: 1280, height: 760 },
  'static-mesh-memory': { title: 'Static Mesh Memory', route: '/static-mesh-memory', width: 1180, height: 720 },
  'skeletal-mesh-memory': { title: 'Skeletal Mesh Memory', route: '/skeletal-mesh-memory', width: 1180, height: 720 },
  'static-mesh-component-memory': { title: 'Static Mesh Component Memory', route: '/static-mesh-component-memory', width: 1280, height: 760 },
  palette: { title: 'Command Palette', route: '/palette', width: 700, height: 600 },
  preview: { title: 'Local Preview', route: '/preview', width: 900, height: 640 },
  'remote-command': { title: 'Remote Command Line', route: '/remote-command', width: 860, height: 560 },
  settings: { title: 'Settings', route: '/settings', width: 1080, height: 780 },
} as const satisfies Record<string, ToolWindowDefinition>

export type ToolWindowKey = keyof typeof TOOL_WINDOWS

export function isToolWindowKey(value: string): value is ToolWindowKey {
  return Object.prototype.hasOwnProperty.call(TOOL_WINDOWS, value)
}

import { memo } from 'react'
import type { ColumnDef } from '../../types/log'
import {
  parseLogEntry,
  formatLogEntry,
  extractLogLevel,
  extractUeLevel,
} from '../../services/log-processor'
import { LOG_LEVEL_COLORS } from '../../types/log'

interface LogRowProps {
  line: string
  columns: ColumnDef[]
}

const UE_LEVEL_COLORS: Record<string, string> = {
  Error: '#f7707a',
  Warning: '#e5c07b',
  Info: '#5fc4a6',
  Debug: '#6cb0f5',
  Verbose: '#a8adb5',
  Fatal: '#ff5fa2',
}

export default memo(function LogRow({ line, columns }: LogRowProps) {
  const entry = parseLogEntry(line)
  const levelChar = extractLogLevel(line)
  const color = LOG_LEVEL_COLORS[levelChar] || '#dfe1e5'
  const ueLevel = extractUeLevel(entry)
  const formatted = formatLogEntry(entry, columns)

  // Apply color coding
  let style: React.CSSProperties = { color }

  // UE level coloring takes priority for the whole line
  if (ueLevel && UE_LEVEL_COLORS[ueLevel]) {
    style = { color: UE_LEVEL_COLORS[ueLevel] }
  }

  // App logs in gray
  if (line.startsWith('[APP]')) {
    style = { color: '#9198a1' }
  }

  return <span style={style}>{formatted}</span>
})

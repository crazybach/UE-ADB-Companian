import { formatLaunchCommand } from './advanced-launch'

const ESCAPED_QUOTE = String.raw`\\\"`

export interface CotfClientOptions {
  activity: string
  project: string
  filehostip: string
}

function escapeParamValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, ESCAPED_QUOTE)
    .replace(/ /g, String.raw`\ `)
}

export function buildCotfClientParams(config: Pick<CotfClientOptions, 'project' | 'filehostip'>): string {
  const project = config.project.trim()
  const filehostip = config.filehostip.trim()
  const parts: string[] = []

  if (project) {
    parts.push(`-project=${ESCAPED_QUOTE}${escapeParamValue(project)}${ESCAPED_QUOTE}`)
  }

  if (filehostip) {
    parts.push(`-filehostip=${escapeParamValue(filehostip)}`)
  }

  return parts.length > 0 ? `${parts.join(String.raw`\ `)}\\` : ''
}

export function formatCotfClientCommand(
  config: CotfClientOptions,
  deviceSerial?: string | null,
): string {
  return formatLaunchCommand(config.activity, buildCotfClientParams(config), deviceSerial)
}

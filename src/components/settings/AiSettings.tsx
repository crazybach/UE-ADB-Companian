import { useEffect, useState } from 'react'
import tool from '../common/tool.module.css'
import styles from './AiSettings.module.css'

const quote = (value: string) => /\s/.test(value) ? `"${value}"` : value

export default function AiSettings() {
  const [info, setInfo] = useState<AiInfo | null>(null)
  const [copied, setCopied] = useState('')

  useEffect(() => {
    void window.electronAPI.getAiInfo().then(setInfo)
  }, [])

  if (!info) return null

  const env = Object.entries(info.env)
  const snippets = [
    {
      title: 'Claude Code',
      text: 'Run once in a terminal. The tools become available in every project.',
      code: [
        'claude mcp add --scope user remote-auto-test',
        ...env.map(([key, value]) => `-e ${key}=${value}`),
        `-- ${[info.command, ...info.args].map(quote).join(' ')}`,
      ].join(' '),
    },
    {
      title: 'Other MCP clients',
      text: 'Add this to the client\'s MCP configuration file.',
      code: JSON.stringify({
        mcpServers: {
          'remote-auto-test': {
            command: info.command,
            args: info.args,
            ...(env.length ? { env: info.env } : {}),
          },
        },
      }, null, 2),
    },
    {
      title: 'Skill',
      text: 'Copy this folder into ~/.claude/skills to teach Claude the usual workflows.',
      code: info.skillDir,
    },
  ]

  return (
    <div className={styles.panel}>
      <div className={tool.content}>
        <h2 className={styles.title}>AI integration</h2>
        <p className={styles.lead}>
          AI agents can drive the connected device through a local MCP server: send console and adb commands,
          launch the app, read logs, take screenshots, and manage schedules. It uses the active profile and
          the selected device, and works with this app closed.
        </p>
        {!info.cliAvailable && (
          <div className={tool.error}>The server is not built yet. Run npm run build first.</div>
        )}
        {snippets.map((snippet) => (
          <section className={styles.snippet} key={snippet.title}>
            <div className={styles.snippetHeader}>
              <div>
                <h3>{snippet.title}</h3>
                <p>{snippet.text}</p>
              </div>
              <button
                className={tool.secondary}
                onClick={() => void window.electronAPI.copyText(snippet.code).then(() => setCopied(snippet.title))}
                type="button"
              >
                {copied === snippet.title ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre>{snippet.code}</pre>
          </section>
        ))}
      </div>
    </div>
  )
}

import fs from 'fs'
import readline from 'readline'
import { ensureRunner } from '../core/scheduler'
import { callTool, findTool, formatData, TOOLS, type ToolResult } from './tools'

/**
 * Tools-only MCP server over stdio, without an SDK dependency.
 *
 * It serves both protocol eras: the stateless 2026-07-28 revision, where every
 * request names its version in `_meta`, and the earlier revisions that open
 * with an `initialize` handshake.
 */

const MODERN_VERSION = '2026-07-28'
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities'
const META_SERVER = 'io.modelcontextprotocol/serverInfo'

const SERVER_INFO = { name: 'remote-auto-test', title: 'Remote Auto Test', version: __APP_VERSION__ }
const CAPABILITIES = { tools: {} }
const INSTRUCTIONS = 'Controls an Unreal Engine game on an Android device over ADB. Call status first to see the device and active profile. Paths, package and activity default to the active profile. Console commands return no output, so confirm results with logcat or screenshot. Use schedule_save for periodic or long sequences.'

interface Request {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message)
  }
}

function toContent(result: ToolResult): Record<string, unknown> {
  const content: Record<string, unknown>[] = [{ type: 'text', text: formatData(result.data) }]
  if (result.imagePath) {
    content.push({ type: 'image', mimeType: 'image/png', data: fs.readFileSync(result.imagePath).toString('base64') })
  }
  return { content, ...(result.isError ? { isError: true } : {}) }
}

/** Returns true for a modern request, false for a legacy one. */
function checkEra(params: Record<string, unknown>): boolean {
  const meta = params._meta as Record<string, unknown> | undefined
  const version = meta?.[META_VERSION]
  if (version === undefined) return false
  if (version !== MODERN_VERSION) {
    throw new RpcError(-32022, 'Unsupported protocol version', {
      supported: [MODERN_VERSION, ...LEGACY_VERSIONS],
      requested: version,
    })
  }
  const capabilities = meta?.[META_CAPABILITIES]
  if (!capabilities || typeof capabilities !== 'object') {
    throw new RpcError(-32602, `Missing _meta field ${META_CAPABILITIES}`)
  }
  return true
}

async function handle(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (method === 'initialize') {
    const requested = params.protocolVersion as string
    return {
      protocolVersion: LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0],
      capabilities: CAPABILITIES,
      serverInfo: SERVER_INFO,
      instructions: INSTRUCTIONS,
    }
  }

  const modern = checkEra(params)
  const complete = modern ? { resultType: 'complete', _meta: { [META_SERVER]: SERVER_INFO } } : {}
  const cache = modern ? { ttlMs: 300_000, cacheScope: 'public' } : {}
  switch (method) {
    case 'server/discover':
      if (!modern) throw new RpcError(-32602, `Missing _meta field ${META_VERSION}`)
      return {
        ...complete,
        ...cache,
        supportedVersions: [MODERN_VERSION, ...LEGACY_VERSIONS],
        capabilities: CAPABILITIES,
        instructions: INSTRUCTIONS,
      }
    case 'ping':
      return complete
    case 'tools/list':
      return {
        ...complete,
        ...cache,
        tools: TOOLS.map(({ name, description, inputSchema, readOnly }) => ({
          name,
          description,
          inputSchema,
          annotations: { readOnlyHint: Boolean(readOnly) },
        })),
      }
    case 'tools/call': {
      const tool = findTool(String(params.name))
      if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(params.name)}`)
      return { ...complete, ...toContent(await callTool(tool, params.arguments)) }
    }
    default:
      throw new RpcError(-32601, `Method not found: ${method}`)
  }
}

export function runMcpServer(): void {
  // Anything other than protocol messages on stdout would break the client.
  console.log = console.error
  const send = (message: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  const cancelled = new Set<string | number>()
  const active = new Set<string | number>()

  try {
    ensureRunner()
  } catch (error) {
    console.error('Could not resume schedules:', error)
  }

  readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    if (!line.trim()) return
    let request: Request
    try {
      request = JSON.parse(line) as Request
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    if (!request || typeof request !== 'object' || typeof request.method !== 'string') {
      send({ id: request?.id ?? null, error: { code: -32600, message: 'Invalid request' } })
      return
    }
    const { id, method, params = {} } = request
    if (id === undefined || id === null) {
      const target = params.requestId as string | number
      if (method === 'notifications/cancelled' && active.has(target)) cancelled.add(target)
      return
    }

    active.add(id)
    let response: Record<string, unknown>
    try {
      response = { id, result: await handle(method, params) }
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32603
      const data = error instanceof RpcError ? error.data : undefined
      response = { id, error: { code, message: (error as Error).message, ...(data ? { data } : {}) } }
    }
    active.delete(id)
    if (!cancelled.delete(id)) send(response)
  }).on('close', () => process.exit(0))
}

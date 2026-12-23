import { runMeshCheck } from '../core/mesh-check'
import { runDaemon } from '../core/scheduler'
import { runMcpServer } from './mcp'
import { callTool, findTool, formatData, TOOLS, type JsonSchema } from './tools'

const USAGE = `UE Console ADB Tool ${__APP_VERSION__}

  cli.js tools                      List every tool
  cli.js tools <tool>               Show a tool's arguments
  cli.js call <tool> [key=value]    Run a tool, for example
                                      call adb_shell command="getprop ro.product.model"
                                      call console_command commands='["stat fps"]'
                                      call schedule_save name=Battle script=auto_battle maxRuns=1
  cli.js mcp                        Start the MCP server on stdio`

/** key=value avoids quoting JSON, which PowerShell 5 passes on incorrectly. */
function parseArguments(values: string[], schema: JsonSchema): Record<string, unknown> {
  return Object.fromEntries(values.map((value) => {
    const separator = value.indexOf('=')
    if (separator < 1) throw new Error(`Expected key=value, got "${value}".`)
    const key = value.slice(0, separator)
    const raw = value.slice(separator + 1)
    const property = schema.properties?.[key]
    if (!property || property.type === 'string') return [key, raw]
    try {
      return [key, JSON.parse(raw) as unknown]
    } catch {
      // A single item is accepted for a list of strings.
      if (property.type === 'array' && property.items?.type === 'string') return [key, [raw]]
      throw new Error(`${key} must be ${property.type}, got "${raw}".`)
    }
  }))
}

async function main(): Promise<number> {
  const [command, name, ...rest] = process.argv.slice(2)
  if (command === 'mcp') {
    runMcpServer()
    return -1
  }
  if (command === 'daemon') {
    await runDaemon()
    return 0
  }
  if (command === 'mesh-check') {
    await runMeshCheck(name, rest[0], rest[1])
    return 0
  }
  if (command === 'tools') {
    if (!name) {
      console.log(TOOLS.map((tool) => `${tool.name.padEnd(20)} ${tool.description}`).join('\n'))
      return 0
    }
    const tool = findTool(name)
    if (!tool) throw new Error(`Unknown tool: ${name}`)
    console.log(`${tool.description}\n\n${JSON.stringify(tool.inputSchema, null, 2)}`)
    return 0
  }
  if (command === 'call' && name) {
    const tool = findTool(name)
    if (!tool) throw new Error(`Unknown tool: ${name}`)
    const result = await callTool(tool, parseArguments(rest, tool.inputSchema))
    if (result.isError) console.error(formatData(result.data))
    else console.log(formatData(result.data))
    return result.isError ? 1 : 0
  }
  console.log(USAGE)
  return command ? 1 : 0
}

main().then((code) => {
  if (code >= 0) process.exitCode = code
}).catch((error: Error) => {
  console.error(error.message)
  process.exitCode = 1
})

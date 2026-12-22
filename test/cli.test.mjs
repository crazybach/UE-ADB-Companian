import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Runs the built CLI against a temporary config folder. No test reaches a real
// device: schedules target a serial that does not exist.
const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'main', 'cli.js')
const OFFLINE = 'no-such-device'
const homes = []
let home

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ue-console-test-'))
  homes.push(home)
})

after(async () => {
  // Removing the schedules makes any background runner exit.
  for (const directory of homes) fs.rmSync(path.join(directory, 'schedules.json'), { force: true })
  await until(() => homes.every((directory) => !fs.existsSync(path.join(directory, 'scheduler.lock'))))
  for (const directory of homes) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5 })
})

const env = () => ({ ...process.env, UE_CONSOLE_ADB_HOME: home })

function cli(...args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { env: env() }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr })
    })
  })
}

async function call(...args) {
  const result = await cli('call', ...args)
  assert.equal(result.code, 0, result.stderr)
  return JSON.parse(result.stdout)
}

async function until(check, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('Timed out')
}

const writeConfig = (config) => fs.writeFileSync(path.join(home, 'app_config.json'), JSON.stringify(config))
const readConfig = () => JSON.parse(fs.readFileSync(path.join(home, 'app_config.json'), 'utf8'))

test('a new installation gets Dev, Stable and Master', async () => {
  const state = await call('profile_list')
  assert.deepEqual(state.profiles.map((profile) => profile.name), ['Dev', 'Stable', 'Master'])
  assert.equal(state.activeProfileId, 'dev')
  assert.equal(state.profiles[2].projectPath, 'D:\\workspace\\client_master\\boom\\client5\\tankshooter.uproject')
})

test('old settings move into the profile of their checkout', async () => {
  writeConfig({
    columns: [1],
    launchActivity: 'com.other/.Main',
    cotfServer: {
      projectPath: 'D:\\workspace\\client_stable\\boom\\client5\\tankshooter.uproject',
      ueCmdBinary: 'D:\\custom\\Cmd.exe',
      fixedArgs: '-custom',
    },
    pullLogs: { androidSavedPath: '/sdcard/Saved', destinationDir: 'D:\\logs' },
  })
  const state = await call('profile_list')
  const [dev, stable] = state.profiles
  assert.equal(state.activeProfileId, 'stable')
  assert.equal(stable.editorCommandLineExe, 'D:\\custom\\Cmd.exe')
  assert.notEqual(dev.editorCommandLineExe, 'D:\\custom\\Cmd.exe')
  assert.equal(dev.packageName, 'com.other')
  assert.equal(dev.cotfArgs, '-custom')
  assert.equal(dev.pullDestinationDir, 'D:\\logs')
  assert.deepEqual(readConfig().columns, [1])
  assert.ok(fs.existsSync(path.join(home, 'app_config.pre-profiles.json')))
})

test('a project outside the known checkouts becomes its own active profile', async () => {
  writeConfig({ globalSettings: { projectPath: 'E:\\work\\client_next\\boom\\client5\\tankshooter.uproject', editorExe: 'E:\\e.exe' } })
  const state = await call('profile_list')
  const active = state.profiles.find((profile) => profile.id === state.activeProfileId)
  assert.equal(active.name, 'client_next')
  assert.equal(active.editorExe, 'E:\\e.exe')
  assert.equal(active.workspaceRoot, 'E:\\work\\client_next')
})

test('profiles can be created, updated and activated', async () => {
  const created = await call('profile_save', 'name=Feature X', 'workspaceRoot=D:\\ws\\feature')
  assert.equal(created.editorExe, 'D:\\ws\\feature\\UnrealEngine\\Engine\\Binaries\\Win64\\UnrealEditor.exe')
  const updated = await call('profile_save', 'name=feature x', 'deviceIp=10.0.0.5')
  assert.equal(updated.id, created.id)
  assert.equal(updated.name, 'Feature X')
  assert.equal(updated.workspaceRoot, 'D:\\ws\\feature')
  assert.deepEqual(await call('profile_activate', 'profile=FEATURE X'), { active: 'Feature X' })
  assert.equal(readConfig().activeProfileId, created.id)
})

test('profiles saved at the same moment are all kept', async () => {
  const names = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6']
  await Promise.all(names.map((name) => call('profile_save', `name=${name}`, 'workspaceRoot=D:\\ws')))
  assert.deepEqual(readConfig().profiles.map((profile) => profile.name).sort(), ['Dev', 'Master', ...names, 'Stable'])
  assert.deepEqual(fs.readdirSync(home).filter((name) => /\.(lock|tmp|corrupt)$/.test(name)), [])
})

test('an unreadable config is kept instead of overwritten', async () => {
  fs.writeFileSync(path.join(home, 'app_config.json'), '{ broken')
  await call('profile_list')
  assert.equal(fs.readFileSync(path.join(home, 'app_config.json.corrupt'), 'utf8'), '{ broken')
})

test('arguments are validated', async () => {
  for (const [args, expected] of [
    [['profile_activate', 'profile=Nope'], /Unknown profile/],
    [['adb_shell'], /missing "command"/],
    [['logcat', 'lines=0'], /at least 1/],
    [['adb_shell', 'command=ls', 'serial=x'], /unknown field "serial"/],
    [['console_command', 'commands=["a","b"]', 'waitSeconds=60'], /schedule_save/],
    [['schedule_save', 'name=x', 'steps=[{"command":"stat fps"}]'], /Interval/],
    [['schedule_save', 'name=x', 'script=missing', 'maxRuns=1'], /Script not found/],
    [['schedule_save', 'name=x', 'maxRuns=1', 'steps=[{"type":"nope"}]'], /must be one of/],
  ]) {
    const result = await cli('call', ...args)
    assert.equal(result.code, 1)
    assert.match(result.stderr, expected)
  }
})

test('a schedule runs in the background, counts runs, stops, and its runner exits', async () => {
  const schedule = await call('schedule_save', 'name=Job', 'intervalSeconds=5', 'maxRuns=2', `device=${OFFLINE}`, 'steps=[{"command":"x"}]')
  const done = await until(async () => {
    const { schedules } = await call('schedule_list')
    return schedules[0].state?.runCount === 2 && schedules[0].state
  }, 25_000)
  assert.equal(done.lastResult, 'failed')
  assert.equal(done.failureCount, 2)
  await until(() => !fs.existsSync(path.join(home, 'scheduler.lock')))

  const { history } = await call('schedule_list')
  assert.equal(history.length, 2)
  const gap = Date.parse(history[0].startedAt) - Date.parse(history[1].finishedAt)
  assert.ok(gap >= 4900 && gap < 9000, `gap was ${gap}ms`)

  // Saving again re-arms the finished job and resets its counter.
  await call('schedule_save', `id=${schedule.id}`, 'maxRuns=1')
  await until(async () => (await call('schedule_list')).schedules[0].state?.runCount === 1)
  await call('schedule_delete', `id=${schedule.id}`)
  assert.equal((await call('schedule_list')).schedules.length, 0)
})

test('a paused schedule does not run', async () => {
  await call('schedule_save', 'name=Paused', 'enabled=false', 'maxRuns=1', `device=${OFFLINE}`, 'steps=[{"command":"x"}]')
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const { schedules, runnerActive } = await call('schedule_list')
  assert.equal(schedules[0].state, null)
  assert.equal(runnerActive, false)
})

test('schedules started at the same moment share one runner', async () => {
  await Promise.all([1, 2, 3, 4, 5, 6].map((index) => (
    cli('call', 'schedule_save', `name=J${index}`, 'intervalSeconds=60', `device=${OFFLINE}`, 'steps=[{"command":"x"}]')
  )))
  const lock = await until(() => fs.existsSync(path.join(home, 'scheduler.lock')) && fs.readFileSync(path.join(home, 'scheduler.lock'), 'utf8'))
  await new Promise((resolve) => setTimeout(resolve, 2500))
  assert.equal(fs.readFileSync(path.join(home, 'scheduler.lock'), 'utf8'), lock)
  assert.equal((await call('schedule_list')).schedules.length, 6)
})

function startMcp() {
  const child = spawn(process.execPath, [CLI, 'mcp'], { env: env(), stdio: ['pipe', 'pipe', 'inherit'] })
  const waiting = new Map()
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    waiting.get(message.id)?.(message)
  })
  let nextId = 0
  return {
    child,
    request: (method, params) => new Promise((resolve) => {
      nextId += 1
      waiting.set(nextId, resolve)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: nextId, method, params })}\n`)
    }),
  }
}

test('MCP: handshake era', async () => {
  const { child, request } = startMcp()
  const { result } = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
  assert.equal(result.protocolVersion, '2025-06-18')
  assert.equal(result.serverInfo.name, 'remote-auto-test')
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')

  const { tools } = (await request('tools/list')).result
  assert.ok(tools.length > 15)
  for (const tool of tools) assert.equal(tool.inputSchema.type, 'object')

  const called = (await request('tools/call', { name: 'profile_list', arguments: {} })).result
  assert.equal(JSON.parse(called.content[0].text).profiles.length, 3)
  assert.equal((await request('tools/call', { name: 'adb_shell', arguments: {} })).result.isError, true)
  assert.equal((await request('tools/call', { name: 'nope' })).error.code, -32602)
  assert.equal((await request('resources/list')).error.code, -32601)

  const exited = new Promise((resolve) => child.on('exit', resolve))
  child.stdin.end()
  assert.equal(await exited, 0)
})

test('MCP: stateless era', async () => {
  const { child, request } = startMcp()
  const meta = (version) => ({
    _meta: { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {} },
  })
  const { result } = await request('server/discover', meta('2026-07-28'))
  assert.equal(result.resultType, 'complete')
  assert.ok(result.supportedVersions.includes('2026-07-28'))
  assert.equal((await request('tools/list', meta('2026-07-28'))).result.resultType, 'complete')
  const { error } = await request('tools/list', meta('1900-01-01'))
  assert.equal(error.code, -32022)
  assert.equal(error.data.requested, '1900-01-01')
  child.stdin.end()
})

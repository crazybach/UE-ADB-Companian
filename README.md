# UE Console ADB Tool

ADB debugger bridge for Unreal Engine on Android. TypeScript + React + Electron, with a command line and MCP server so AI agents can use the same tools.

## Prerequisites

- [Node.js](https://nodejs.org/) >= 18
- [Android Debug Bridge (ADB)](https://developer.android.com/tools/adb) in your `PATH`

## Install, run, test

```bash
npm install
npm run dev                      # dev server with hot reload
npm run build                    # output in out/ (main, preload, renderer, cli)
./node_modules/.bin/electron .   # run the built app
npm test                         # builds, then tests; no device needed
```

## Environment profiles

A profile holds everything that differs between environments: package and activity, `.uproject`, COTF server and client values, device paths, log and capture folders. Manage them in **Settings**: create, rename, duplicate, delete, or detect paths from a working folder.

- Every tool window opens prefilled from the active profile. Edits stay in that window until you save them to the profile.
- Switching the profile refills every open window.
- The first launch converts older settings into profiles and keeps a copy at `~/.ue_console_adb/app_config.pre-profiles.json`.

## Schedules

**Scheduler** repeats a list of console or adb shell commands at an interval. One small background process runs them, so they continue while the app is closed. After a reboot they resume when the app or the MCP server next starts.

## AI agents (MCP, CLI, skill)

Run `npm run build` once, then:

```bash
claude mcp add --scope user remote-auto-test -- node <repo>/out/main/cli.js mcp
```

This repository's `.mcp.json` already registers the server for sessions opened here. **Settings > AI integration** shows ready-to-copy setup for other clients and the location of the skills (`.claude/skills`): `remote-auto-test` for controlling the game, and `static-mesh-check` for checking LODs, bounds and collision of static meshes and comparing two builds.

Claude Code asks before each tool call by default. To run without prompts, add `mcp__remote-auto-test__*` to `permissions.allow` in your Claude Code settings. The tools include raw adb shell access, so allow this only for devices you are happy for an agent to control.

The same tools work from a terminal:

```bash
node out/main/cli.js tools
node out/main/cli.js call status
node out/main/cli.js call console_command commands="stat fps"
```

## Project structure

```
src/
  core/         Config, adb, jobs and scheduler; no Electron, shared by app and CLI
  cli/          Command line, MCP server and tool registry
  main/         Electron main process and IPC handlers
  preload/      Context bridge
  components/   UI (sidebar, settings, log display, tool screens)
  hooks/        React hooks (profiles, log stream, config, autocomplete)
  stores/       Zustand state stores
  services/     Log processing and profile logic
  types/        TypeScript types
  data/         UE command palette / console command JSON data
test/           CLI, scheduler and MCP tests
```

Set `UE_CONSOLE_ADB_HOME` to use a config folder other than `~/.ue_console_adb`.

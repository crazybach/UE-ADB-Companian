---
name: remote-auto-test
description: Control an Unreal Engine game on a connected Android device over ADB - send console commands, launch or restart the game with UE arguments, read logcat, take screenshots, pull Saved logs, capture memory reports, start the COTF server, run Auto Test scripts, and set up periodic or background jobs. Use for any request to test, profile, monitor or reproduce something on the device, or to repeat an adb or console command on an interval.
---

# Remote Auto Test

Work through the `remote-auto-test` MCP tools. If they are not available, run the same tools from the
RemoteAutoTest checkout (build once with `npm run build`):

```
node out/main/cli.js tools
node out/main/cli.js call <tool> key=value
```

## Rules

1. Call `status` first. It shows the devices, the default device and the active profile.
2. Paths, package and activity come from the active profile. Pass `profile` to use another one for a single
   call; use `profile_activate` only when the user wants to switch, because it also changes the desktop app.
3. With several devices connected and none selected, ask which one instead of picking.
4. `console_command` succeeding only means the command was delivered. Confirm the effect with `logcat` or
   `screenshot` before reporting that it worked.
5. Launch arguments need a fresh process: use `launch_app` with `restart: true`. The game needs time to load,
   so check `logcat` or a screenshot before sending commands.
6. `inject_command_line` persists across launches. Tell the user when you leave one in place.

## Choosing a tool

| Goal | Tool |
| --- | --- |
| A few commands now | `console_command` |
| Commands with long waits, or a CSV script | `schedule_save` with `maxRuns: 1` |
| Repeat on an interval | `schedule_save` with `intervalSeconds` |
| A saved palette button | `list_shortcuts`, then `run_shortcut` |
| Check static meshes, LODs, bounds or collision | the `static-mesh-check` skill |
| Anything else on the device | `adb_shell` |

## Background jobs

Jobs run in a separate process and continue after the conversation ends. Example, every five minutes:

```json
{
  "name": "Memory watch",
  "intervalSeconds": 300,
  "maxRuns": 12,
  "steps": [
    { "type": "shell", "command": "dumpsys meminfo net.boomgame" },
    { "type": "screenshot" }
  ]
}
```

- Prefer a `maxRuns` limit. If the user asked for no limit, tell them the job name and how to stop it.
- Check progress with `schedule_list`. Step output is not stored, only success or failure, so use steps that
  leave evidence (screenshots, logs) when results matter.
- Pause with `schedule_save` `{ "id": "...", "enabled": false }`, or remove with `schedule_delete`.
- Jobs share one device queue and never overlap.

## Typical flow: reproduce and collect evidence

1. `status`
2. `launch_app` with `restart: true` and the arguments under test
3. `logcat` with `filter` until the level has loaded
4. `console_command` for the scenario
5. `screenshot` and `logcat` with `levels: ["E", "F"]`
6. `pull_logs` when the user needs the full Saved folder

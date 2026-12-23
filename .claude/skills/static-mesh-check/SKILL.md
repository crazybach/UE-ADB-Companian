---
name: static-mesh-check
description: Static mesh check. Goes through the static meshes of a branch on the device, shows each one alone on a black screen with the camera fitted to its bounds, and records a picture of every LOD, a picture of bounds and collision, and the numbers - triangles, vertices and sections per LOD, bounds, collision shapes and settings. Writes an HTML report that can compare any two builds with up and down changes. Use when asked to check, review or capture static meshes, LODs, bounds or collision of assets, or to find out which assets changed between two builds.
---

# Static mesh check

Uses only native Unreal console commands over ADB, so it works on any installed Development build without a change to
the game. Nothing in the project or in the level is saved.

| File | Purpose |
|---|---|
| `report.mjs` | Writes the data of a run and updates the report site. The check runs it by itself |
| `web/` | The report site: `index.html`, `app.js`, `app.css`, and `compare.js` with the comparison rules |

The check itself is part of the app: `src/core/mesh-check.ts`, and `src/core/asset-preview.ts`, which the Asset
Preview window uses too.

## Before the first run

1. **The game is open in the lobby** on the device, logged in. The check does not start or restart it.
2. **The asset list exists.** It is `config/asset-preview/static-meshes.json`, made from the Content folder of a branch:

   ```
   node scripts/generate-asset-preview-list.mjs <project>/Content
   ```

   This writes the default list to `src/data/asset-preview/`; delete the copy in `config/asset-preview/` to take the new
   one over. The list holds internal asset names, so it is not in the repository. **Do not commit it, and do not commit
   or publish the results.**

The check takes over the game: it opens the preview scene and the match that was running is gone. Ask first when
somebody may be using the device.

## Run it

```
node out/main/cli.js call static_mesh_check max=20
node out/main/cli.js call static_mesh_check_status
```

With MCP: the tools `static_mesh_check` and `static_mesh_check_status`. The first returns the `runDir` at once and the
check goes on in the background.

| Argument | Default | Meaning |
|---|---|---|
| `max` | `20` | Assets, spread evenly over the list. `0` = all |
| `filter` | | Only assets whose path contains all of these words, for example `filter="Vegas Building"` |
| `names` | | Exactly these assets, by name or path: `names=["SM_A","SM_B"]` |
| `sameAs` | | A run folder: check the same assets again |
| `resume` | | A run folder: continue a stopped run |
| `outputDir` | `~/.ue_console_adb/runs/static-mesh-check` | The site folder |

An asset takes about 10 seconds: 20 assets 4 minutes, 100 about 18 minutes, all 2,000 about 6 hours. Suggest
`max=20` first, or a `filter` for one area, and say how long the chosen run takes.

A tablet on the USB port of a PC loses about 10% battery per hour while the game runs. Check the battery before a long run,
and use a powered hub or `resume` for all assets.

Look at the status not more often than once a minute. `static_mesh_check_status stop=true` stops after the current
asset. When it is finished, open `<runDir>/report.html` for the user and name what stands out.

## Compare two builds

1. Run the check on the first build.
2. Install the other build, open the game, and check the same assets: `static_mesh_check sameAs=<runDir of step 1>`
3. Open the report and click **Compare**.

Assets are matched by their path. Every number reads `previous → current ▲ change`:

- **Red ▲** is more triangles, vertices, sections or collision shapes. **Green ▼** is less.
- **Blue** is a change that is neither better nor worse: number of LODs, size, position of the bounds, type of collision.
- **New** and **Removed** are assets that only one of the builds has.
- **What changed** at the top lists every difference, the biggest first. **Show** filters the assets below it.
- **Difference** marks pixels that differ in red. Leaves that move in the wind and animated materials always differ, so
  look for shapes. Click a picture for a slider between both builds.

If a mesh has other bounds in the second build, the camera moves with them and the whole picture differs.

## Results

```
runs/static-mesh-check/                        the report site; share this whole folder inside the company only
  index.html                                   open this: all builds and comparisons
  <branch>/<build id>/<date and time>/         one run
    report.html                                opens the site at this run
    summary.csv                                one row per LOD, for spreadsheets
    assets.jsonl                               all values, one asset per line
    <asset>/  lod0.png  lod1.png  collision.png
    run.json, progress.json, runner.log        setup, state, messages of the check
```

- **Bounds** are the ones the game uses for culling, including the extension set in the asset. Size and centre are
  relative to the pivot.
- **Collision** shows the simple shapes. A mesh with "Complex as simple" collides with its own triangles, which a packaged
  build cannot draw; the text says so. "Enabled" is the setting of the asset, and an actor in a level can override it.
- **Not in this build** is not an error: the list comes from the branch, and only assets that some map or blueprint uses
  are packaged.
- **Incomplete** means that assets are missing or failed. The report says why. If the game stopped, open it again and
  continue with `resume`.
- The lowest strip of every picture is black, because the build draws its version and frame rate there.
- Copy the folders of several PCs together, or delete old runs, then list them again:
  `node .claude/skills/static-mesh-check/report.mjs <site folder>`

## How it isolates and frames a mesh

For changes, or to do it by hand with `console_command`:

| Step | Command |
|---|---|
| Open the preview scene | `readytorental 20013 0 0 0 0 0 0` |
| Hide the HUD, before the debug camera is on | `ToggleBattleHUDVisibility` |
| Hide every actor | `ke * SetActorHiddenInGame true` |
| Show the light again | `ke DirectionalLight3_0 SetActorHiddenInGame false`, and the same for the sky light |
| Same view on every device | `fov 60`, then `debugcamsettransform X Y Z Pitch Yaw 0` |

- Actors created after the hiding are visible, which is how only the preview mesh is left. With everything hidden,
  `ShowFlag.Collision 1` draws the collision of that mesh alone.
- The game keeps the height of the view on all screens, so `fov` counts for 16:9 and other screens see more or less at the
  sides. `buildFitCommand` in `src/services/asset-preview.ts` takes that into account.
- Opening the preview scene again brings everything back. The check does this at the end, also after a failure.

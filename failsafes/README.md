# Failsafe macro callbacks

Detectors report observations. A macro decides what to do in `onFailsafeTrigger(event)`. Both default callbacks on `ModuleBase` are empty. Enabling a detector therefore adds notifications without imposing a stop, a lobby change or a restart on a macro.

- **Global** events are sent to the protected runs captured by the detector. A positive intensity is counted once. With **Notify Macro Intensity** enabled, the delta also reaches `onFailsafeIntensity(delta)` before `onFailsafeTrigger(event)`. Count it in one callback only.
- **Local** events describe a single run, such as an unexpected menu or an unconfirmed harvest. They use `onFailsafeTrigger(event)` with zero intensity and do not call `onFailsafeIntensity`. A local event with zero intensity can still require attention. Use `infoOnly` to identify diagnostics.

Both callbacks only reach enabled macros that do not set `ignoreFailsafes`. Delayed detections capture the active runs at detection time. Disabling, restarting or reassigning a macro invalidates its old delivery. Other runs can still receive the event. World changes, warps and death cancel pending detections. A failing callback is logged without interrupting delivery to other macros. The event and its flat `details` object are frozen so one macro cannot change the data received by another.

| Field       | Meaning                                                                                 |
| ----------- | --------------------------------------------------------------------------------------- |
| `type`      | Name of the detector.                                                                   |
| `scope`     | Either `global` or `local`.                                                             |
| `source`    | Name of the reporting macro for local events and global Item Change. Otherwise `null`.  |
| `reason`    | Human-readable reason without chat formatting.                                          |
| `intensity` | Non-negative intensity added by this detection.                                         |
| `infoOnly`  | True for a null TP and for the first death. A macro can still respond to a first death. |
| `timestamp` | Time the detection is reported, in Unix milliseconds.                                   |
| `details`   | Detector-specific data captured for this detection.                                     |

| `type`           | `details`                                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Chat Mention`   | `blockedWord`, `fullMessage`, `isHigh`                                                                               |
| `Player Grief`   | `kind` (`inside` or `nearby`), `playerId` (UUID), `playerName`, `distance` in blocks                                 |
| `Item Change`    | `count` for a persistent mismatch, or optional context such as `slot` for a confirmed missing tool                   |
| `Repeated Death` | `count` including this death and `windowMs` (300000)                                                                 |
| `Rotation`       | `fromYaw`, `fromPitch`, `toYaw`, `toPitch`, `yawDiff`, `pitchDiff`, `totalRotation` in degrees                       |
| `Slot Change`    | `fromSlot`, `toSlot` (1-based hotbar slots)                                                                          |
| `TP`             | `isNullPacket`, `toX`, `toY`, `toZ`. Ordinary teleports also include `fromX`, `fromY`, `fromZ`, `distance` in blocks |
| `Velocity`       | `speed` (the magnitude used by the detector)                                                                         |

Null teleport packets produce an informational `TP` event with `intensity: 0` and `details.isNullPacket: true`. They do not increase intensity or invoke `onFailsafeIntensity`.

## Global events and scoring

**Item Change** is on by default. Three consecutive ticks with the wrong tool or a confirmed missing tool at startup or after refueling can trigger it. **Item Change** and **Slot Change** each contribute 50 points to the recent global total. Neither event increases a built-in macro's exit or lobby counter.

**Repeated Death** is on by default. You can turn it off under **Settings → Failsafes → Enabled Failsafes**. Each death observed while protection is active produces one global event, regardless of how many macros are running. The rolling five-minute window is shared across runs and lobby changes. It excludes deaths at least five minutes old. The first death has intensity 0 and `infoOnly: true`. Subsequent deaths contribute 25, 50, 100, 200 and so on. The event is delivered even when its intensity is zero.

| Macro      | Direct exit              | Exit score                             | Lobby score                                | Default exit / lobby thresholds |
| ---------- | ------------------------ | -------------------------------------- | ------------------------------------------ | ------------------------------- |
| Slayer     | Item Change, Slot Change | TP, Rotation, Velocity                 | Chat Mention, Player Grief, Repeated Death | 150 / 100                       |
| Scatha     | Item Change, Slot Change | TP, Rotation, Velocity, Repeated Death | Chat Mention, Player Grief                 | 150 / 100                       |
| Commission | Item Change, Slot Change | TP, Rotation, Velocity, Repeated Death | Chat Mention, Player Grief                 | 150 / 100                       |

Each macro uses `onFailsafeTrigger` independently of **Notify Macro Intensity**. Both scores start at zero and lose 5 points every ten seconds by default. At the threshold the macro requests a stop or a lobby switch. Exits take priority. Slayer defers exits through the boss phase and keeps the first direct-exit reason. Scatha retains its death recovery and stops if the death reaches the exit threshold. Commission waits for refueling or respawn before switching and clears only the lobby score on returning to the mines. Its former switch threshold and decay settings carry over.

Fishing Helper, Bazaar transactions and the Excavator stop even on the first reported death. These macros check the event type before filtering informational events. Independent Mining Bot and Nuker stop on positive movement corrections, item or slot changes and the third reported death in the window. Their parent macros handle global events when they manage these tasks. Farming distinguishes active harvesting from intentional rewarps, equipment changes and tool restoration. Expected route destinations are checked when a TP arrives, before delayed delivery.

## Local observations and macro decisions

Use **Settings → Failsafes → Enabled Failsafes** to select detectors. Local checks report facts through `this.emitFailsafe(type, reason, details)` or the run checks. Only the macro controls its inputs. Calls to `checkFailsafeTool(valid, reason)` and `checkUnexpectedGui(unexpected)` return the mismatch or screen condition so the caller can pause its own work immediately.

| Type                | Default | Detection                                                                                                                                                                                      | Examples of macro responses                                                                                                                          |
| ------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| GUI Open            | On      | Reports `screen`, `elapsedMs`, `timeoutMs` and `timedOut` after 2 seconds for unexpected screens and at the configured timeout (default 30 seconds) for any screen still blocking the run.     | A macro identifies expected menus, pauses for unexpected screens and can stop when `timedOut` is true.                                               |
| Blocks Not Breaking | On      | Shared mining checks report coordinates, `activeTicks` and `timeoutTicks`. The limit is three times the expected break time, clamped to 200–1200 active ticks. Scatha has its own block timer. | Mining Bot, Nuker, Ore and Glowing Mushroom stop. Scatha switches lobbies. Scatha keeps its legacy timeout behavior even when reporting is disabled. |
| Low BPS             | On      | After three confirmed harvests in a row, 160 active harvesting ticks without confirmation report `row`, `confirmed` and `idleTicks`.                                                           | Garden farming stops. Turning, rewarping and interrupted harvesting reset the window.                                                                |
| Failed Rod Cast     | On      | Four actual casts without a bobber within 3 seconds each report `count` and `timeoutMs`. A bobber without a bite counts as a successful cast.                                                  | Fishing Helper stops. Its existing **Rod macro check** handles trajectory and ground checks separately.                                              |

The shared mining, crop and missing-bobber counters reset during unstable network conditions. A change to a tool's lore, durability or fuel alone does not change its ID.

### Module actions

Import module operations from `utils/player/Actions`. Read item data and menu titles from `utils/player/Inventory`. Each action records the protected runs active when it starts. Restarting a macro gives it a new run. Unloading the world clears the records.

| Operation             | Entry point                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Select or edit a slot | `setItemSlot(slot, this)` schedules a guarded change. `ensureHeldSlot(slot)` returns true once the item is already selected. Use `clickSlot`, `clickItem` or `clickItems` for ordinary container clicks.                                         |
| Use an item           | `useItem()`, `holdUse(pressed)`, `useItemAt(yaw, pitch)` or `useItemOn(hit, this, menu)`. Use `useAbiphone(this, slot)` to check the selected item before calling.                                                                               |
| Open a known menu     | `sendCommand('bz apple', this)` recognizes Bazaar. The other built-in commands are `managebazaarorders`, `trades`, `pets`, `anvil`, `stats`, `hotm` and `loadouts`.                                                                              |
| Open a custom menu    | Supply a matcher in `sendCommand(command, this, menu)`, `useItem(this, menu)` or `clickMenuSlot(slot, this, menu, shift, button)`. Use `openMenu(this, menu, action)` for a custom interaction and `expectMenu(this, menu)` for a passive event. |
| Manage the inventory  | `openInventory(this)` and `closeInventory()` handle the player inventory. Use `closeScreen()` to dismiss a screen such as a sign editor.                                                                                                         |

A regular expression or predicate matches the container title with formatting removed. A string matches a screen class such as `SignEditScreen`. A helper can pass a function that checks whether the request is current in place of the module. Unknown commands and ordinary item use do not predict a screen. An exception or a false result cancels a pending menu request.

- **Slot Change** checks whether the server reversed a module selection made in the last second. At the configured reaction time, the detector skips a matching correction only if the intended slot has been restored or a later module selection has taken effect. A correction that sticks or selects an unrelated slot still counts.
- **Item Change** pauses work immediately on a mismatch. A selected or edited hotbar slot gets one second to synchronize before the three-tick check starts. Closing the container renews this window for its edited slots. Pass a zero-based slot as the third argument to `checkFailsafeTool` when checking equipment outside the selected slot. After refueling, the mining macros wait up to three seconds for the original tool ID in the original slot. An occupied slot with a tool on the cursor requires manual placement.
- **GUI Open** tracks a request for four seconds. The first matching screen consumes matching retries. Paused runs skip the two-second warning and retain the configured timeout. A manual reopen needs a new request to qualify.
- **Phone swaps** use `findPhoneSlot` to skip reserved hotbar slots. Declare zero-based slots in the ModuleBase options, for example `protectedHotbarSlots: (module) => [module.drill?.slot]`. A fixed array also works. Call `swapInventoryStep(backpack, hotbar, step, restoring)` for steps 0–2 using screen slots 9–35 and 36–44. The helper rechecks the cursor, phone and destination as the swap proceeds. When all slots are reserved, the commission macro can use an emissary. Refueling and Slayer stop the swap.
- **Menu progress** pauses the GUI timer for parallel runs on the same requested screen. Only the owner or a related managed run can report progress with `recordMenuProgress(this)`. Bazaar uses `recordBazaarProgress` on an order poll, a confirmed claim or a bounded wait. On the Trades screen, Bazaar to NPC renews the timer only after confirming a stack decreased. After three seconds without progress, or when the reporting run ends, the normal GUI timer starts again. The transaction's own timeouts still apply.
- **Trade synchronization** uses `clickBazaarOrderSlot` from `utils/BazaarOrders` for order navigation and claims. Use `clickTradeSlot` from `utils/player/Actions` for purchases, sales and exchanges. For three seconds after a click, only matching arrivals and targeted removals qualify for the hotbar sync window. Bulk sales use the cached Bazaar product list. An independent Nuker can update its empty or non-mining slot after a matching transfer. A replaced stack or missing required tool still goes through the normal checks.

Run `python3 .github/scripts/check-actions.py` from the repository root to find direct client calls in modules and utilities. The check covers common call forms. Review custom callbacks and menu matchers when adding a new flow.

### Managed macros

Start a managed task with `child.toggle(true, this)` to subscribe the current parent run to its local events. The legacy boolean argument still suppresses the child overlay. Dispatch goes from the outermost current parent to the source. It skips any run disabled or replaced by an earlier callback. Other macros and siblings do not receive that local event.

A macro may call `this.stopForFailsafe(reason, type)` to disable itself and record a critical notification. Its own `onDisable(context)` handles cleanup of any tasks it owns. The helper does not traverse or toggle other macros. A parent can also let a child continue, or report its own decision with `this.reportFailsafeAction(type, reason, action, level)`. The disable record exposes `context` and `failsafeType` through `MacroState.getLastDisableMeta(name)`.

```js
onFailsafeTrigger(event) {
    if (event.infoOnly || event.scope !== 'local') return;
    if (event.type === 'GUI Open' && event.details.timedOut) {
        this.stopForFailsafe(event.reason, event.type);
    }
}
```

Limbo recovery shares one pending command sequence across affected macros. Toggle a paused macro to remove it from recovery. Disconnecting, starting another top-level macro or a protection stop cancels pending recovery. A restart requires a loaded SkyBlock world and the original disable record.

## Intensity, alerts and history

- The recent total counts each detection once. Contributions fade linearly over **Intensity Window (s)** (default 60). The total clears after the last protected run ends. The recent total is independent of each macro's lobby and exit counters.
- **Chat Keywords** and **Ignored Players** accept comma-separated lists. English words use word boundaries. Your own name is also checked in incoming chat. Ignored players are excluded from chat and proximity checks.
- Informational events appear in local chat and history. Positive detections below 50 display a warning. A detection worth at least 50 points raises a high alert. A protection stop raises a critical alert. Repeated notifications of the same kind and macro are grouped for four seconds. A higher severity can still be displayed. High and critical alerts support sound, overlay and optional window focus.
- A lobby switch shows a warning notification without an overlay, sound or window focus. The detection that prompted the switch keeps its own alert level.
- In **Settings → Failsafes → Play sound on check**, select **High**, **Critical**, both or neither. Only **Critical** is selected by default. If you previously turned off alert sounds, both levels stay muted.
- Selecting either level shows **Alert Volume (%)**, which defaults to 75%. Set it to 0 to mute sounds without hiding the overlay. **Preview sound** uses the saved volume even when neither level is selected.
- To change the default **K** shortcut, click **Dismiss Failsafe Alert** and press a key. Press **Esc** to cancel. You can also change the shortcut under **Controls → Key Binds → V5 Core**. Existing **Cancel Reaction** bindings carry over. The shortcut or `/v5failsafes dismiss` closes the overlay and stops the sound without resuming a stopped macro.
- **Preview alert** or `/v5failsafes preview` previews a high alert without changing macro state, score or history. It plays sound only when **High** is selected. The legacy `/trigger` shortcut works where the server has no command with that name.
- `/v5failsafes [page]` displays the 50 most recent detections and actions in memory, five per page. History omits chat contents and player identifiers. Live callbacks still receive the original details.

## TP and Rotation intensity

Local chat and `/v5failsafes` show the starting and ending XYZ coordinates for TP and the starting and ending yaw and pitch for Rotation, even with **Failsafe Debug** off. These values come from the moment the correction arrived. The overlay shows the same values. When no overlay appears, the notification includes them instead.

The chat summary shows the distance or total angle, the points added after any rollback adjustment and the recent total. A null TP shows only its destination and the no-action notice.

Adjust these controls in **Settings → Failsafes**. Changes apply to new corrections after you close the settings screen.

| Setting              | Default | Effect                                                                                                                                                          |
| -------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lag Gap Range (ms)   | 250–750 | The gap score rises linearly from 0 to 1 between the two handles. Equal handles give a single threshold.                                                        |
| Rollback Window (ms) | 250     | Allows movement this far before a gap and corrections this far after it. Increase this if debug reports `gap outside window`.                                   |
| Failsafe Debug       | Off     | Shows network timing and intensity in local chat. TP and Rotation also show the rollback decision, including reductions to zero. Works with Developer Mode off. |

### Timing

The detector checks both the ongoing gap at packet receipt and completed gaps within the window. It retains long intervals separately so a burst of queued packets cannot displace them. The strongest interval between incoming server ping packets is scaled by the preceding median tick interval (3–8 samples). At a steady 100 ms per tick, a 1000 ms gap counts as 500 ms. At 50 ms per tick or faster, the raw duration applies.

The existing stats request supplies a second signal. A recent reply or pending request can contribute the delay **above** the player's median RTT (3–8 prior samples). This signal has half weight and can never silence a correction by itself. The detector uses the stronger signal without adding the two scores. Stable high latency alone contributes zero. The HUD's 20-sample average Ping and smoothed TPS are for comparison only.

### Movement and intensity

The detector checks up to 2.5 seconds of outgoing movement captured before the correction. A historical pose must be at least 100 ms old. A stationary pose remains valid until the next movement packet. TP requires a position match. Angle changes of up to 0.5° are ignored for TP, and a larger angle mismatch reduces the match quality. Rotation compares angles even if the player moved to a different position. Both require evidence of movement away from the target. For full weight, the sent position or angle must first move at least halfway away from the target during the gap. Other movement within the window receives half weight.

The rollback score multiplies the signal strength by the match quality. If regular packets have not resumed by the detection delay, the score is halved. With default settings at 20 TPS, an exact match and normal recovery, a 500 ms gap reduces 50 points to 25. A gap of at least 750 ms reduces them to zero. A correction to an unrelated position or angle retains full intensity.

Ordinary TP and Rotation events include `details.baseIntensity` and `details.rollbackConfidence` (0–1). Intensity is rounded to tenths with a minimum of 1 unless the score reaches 1. At that point the correction sends neither callback. A macro that stops on every trigger still stops for a positive intensity.

### Reading debug output

Timing for TP and Rotation is captured when the correction arrives. Recovery is checked when the detection delay expires. `pending` is the elapsed wait for a stats reply, and `n/a` means a measurement is unavailable. Compare the scaled tick gap or excess RTT with the configured range. The last line names the selected signal and shows recovery, the number of sent poses and the match quality. A high gap score with `target off sent path` keeps the full intensity. Other failsafes show network timing at report time and keep their original intensity.

## Recording the latest reason

```js
class MyMacro extends ModuleBase {
    onFailsafeTrigger(event) {
        this.lastFailsafeTrigger = event;
    }
}
```

# Failsafe macro callbacks

Macros can override `ModuleBase.onFailsafeTrigger(event)` to receive the reason for a failsafe detection. `FailsafeUtils.reportTrigger(...)` first applies the existing intensity update, then sends the event through `MacroState.notifyFailsafeTrigger(event)`.

**Notify Macro Intensity** controls the `onFailsafeIntensity(delta)` callback. Macros still receive trigger events when that setting is off. Both callbacks use the same final intensity. Adding `event.intensity` to a counter already updated by `onFailsafeIntensity` would count the increase twice.

Both callbacks only reach enabled macros that do not set `ignoreFailsafes`. A failing callback is logged without interrupting delivery to other macros. The event and its flat `details` object are frozen so one macro cannot change the data received by another.

| Field       | Meaning                                                                    |
| ----------- | -------------------------------------------------------------------------- |
| `type`      | Detector name from the table below; use this to select a handler.          |
| `reason`    | Human-readable reason without chat formatting.                             |
| `intensity` | Non-negative intensity added by this detection, not the accumulated total. |
| `timestamp` | Time the detection is reported, in Unix milliseconds.                      |
| `details`   | Detector-specific data captured for this detection.                        |

| `type`         | `details`                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Chat Mention` | `blockedWord`, `fullMessage`, `isHigh`                                                                               |
| `Player Grief` | `kind` (`inside` or `nearby`), `playerId` (UUID), `playerName`, `distance` in blocks                                 |
| `Rotation`     | `fromYaw`, `fromPitch`, `toYaw`, `toPitch`, `yawDiff`, `pitchDiff`, `totalRotation` in degrees                       |
| `Slot Change`  | `fromSlot`, `toSlot` (1-based hotbar slots)                                                                          |
| `TP`           | `isNullPacket`, `toX`, `toY`, `toZ`; ordinary teleports also include `fromX`, `fromY`, `fromZ`, `distance` in blocks |
| `Velocity`     | `speed` (the magnitude used by the detector)                                                                         |

Null teleport packets produce an informational `TP` event with `intensity: 0` and `details.isNullPacket: true`. They do not increase intensity or invoke `onFailsafeIntensity`.

## TP and Rotation intensity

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

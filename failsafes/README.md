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

Adjust both controls in **Settings → Failsafes**. Changes apply to new corrections when you close the settings screen.

| Setting              | Default | Effect                                                                                                                                        |
| -------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Lag Gap Range (ms)   | 250–750 | The gap score rises linearly from 0 to 1 between the two handles. It stays at 1 above the upper value. Equal handles give a single threshold. |
| Rollback Window (ms) | 250     | Includes movement sent this far before a gap and corrections received this far after it. Increase this for late corrections.                  |

The range measures time between incoming server ping packets. Stable high round-trip latency alone causes no reduction. If the preceding eight intervals average more than 50 ms, both limits scale by that average divided by 50 ms.

The detector resolves relative coordinates and angles and checks up to 2.5 seconds of outgoing movement captured before the correction. Without a qualifying gap and evidence that the player moved away from a matching historical pose, the full intensity applies. Position and angle must match the same sample. Less precise matches receive a smaller reduction.

The rollback score multiplies the gap score by the match quality. If regular packets have not resumed by the detection delay, the score is halved. With default settings at 20 TPS, an exact match and normal recovery, a 500 ms gap reduces 50 points to 25. A gap of at least 750 ms reduces them to zero.

Ordinary TP and Rotation events include `details.baseIntensity` and `details.rollbackConfidence` (0–1). The final intensity is rounded to the nearest point, with a minimum of 1 unless the score reaches 1. At that point the correction sends neither callback. Developer chat shows the gap, match quality, recovery state and intensity change, including reductions to zero. A macro that stops on every trigger still stops for a positive intensity.

## Recording the latest reason

```js
class MyMacro extends ModuleBase {
    onFailsafeTrigger(event) {
        this.lastFailsafeTrigger = event;
    }
}
```

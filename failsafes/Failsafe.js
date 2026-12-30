import { registerSkyblockEvent } from '../utils/SkyblockEvents';
import { MacroState, isFailsafeMacroRunning, subscribe } from '../utils/MacroState';
import { finiteNumber } from '../utils/NumberUtils';

const pending = new Set();
const flush = register('tick', () => {
    const now = Date.now();
    for (const task of pending) {
        if (task.owner.generation !== task.generation || !task.runs.some((run) => MacroState.isCurrentRun(run))) {
            pending.delete(task);
            continue;
        }
        if (now < task.at) continue;
        pending.delete(task);
        try {
            task.callback(task.runs);
        } catch (e) {
            console.error(`Failsafe detection: ${e}\n${e.stack}`);
        }
    }
    if (!pending.size) flush.unregister();
}).unregister();

export class Failsafe {
    _disabledUntil = 0;
    generation = 0;

    constructor() {
        register('worldLoad', () => this._setDisabled(1000));
        register('worldUnload', () => this.reset(true));
        for (const event of ['serverchange', 'death', 'warp']) registerSkyblockEvent(event, () => this._setDisabled(1000));
        subscribe(() => {
            if (!this.isActive()) this.reset();
        });
    }

    isActive() {
        return isFailsafeMacroRunning();
    }

    get disabled() {
        return Date.now() < this._disabledUntil;
    }

    reset() {
        this.generation++;
    }

    _setDisabled(durationMs) {
        this.reset(true);
        this._disabledUntil = Math.max(this._disabledUntil, Date.now() + durationMs);
    }

    schedule(settings, callback, runs = MacroState.getFailsafeRuns()) {
        if (!runs.length) return;
        const delay = settings ? Math.max(0, Math.floor(finiteNumber(settings.FailsafeReactionTime, 650) - 50)) : 0;
        const task = { owner: this, generation: this.generation, at: Date.now() + delay, runs, callback };
        // Packet listeners run on the connection thread. Only the client thread owns the queue and calls macros.
        Client.scheduleTask(() => {
            if (task.generation !== this.generation) return;
            pending.add(task);
            if (!flush.isRegistered()) flush.register();
        });
    }
}

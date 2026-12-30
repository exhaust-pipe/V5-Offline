import { Blocks, BP } from '../../utils/Constants';
import { observeBlockUpdates } from '../../failsafes/BlockUpdates';

export class MiningProgress {
    constructor(owner) {
        this.owner = owner;
        this.reset();
        observeBlockUpdates(
            owner,
            () => this.targets,
            (pos, state) => this.confirm(pos, state)
        );
        owner.on('worldUnload', () => this.reset());
    }

    reset() {
        this.run = this.owner.failsafeRun;
        this.targets = null;
        this.activeTicks = 0;
        this.lastAttempt = 0;
        this.lastTick = null;
        this.timeoutTicks = 200;
        this.reported = false;
    }

    confirm(pos, state) {
        const previous = this.targets.get(`${pos.getX()},${pos.getY()},${pos.getZ()}`);
        if (previous && !previous.equals(state.getBlock())) this.reset();
    }

    attempt(x, y, z, expectedTicks = 0, interval = 1) {
        if (!this.owner.isFailsafeEnabled('Blocks Not Breaking') || !this.owner.isFailsafeNetworkStable()) {
            this.reset();
            return true;
        }
        const now = Date.now();
        if (this.owner.failsafeRun !== this.run || now - this.lastAttempt > 1500) this.reset();
        const key = `${x},${y},${z}`;
        if (!this.targets?.has(key)) {
            const state = World.getWorld()?.getBlockState(new BP(x, y, z));
            if (!state || state.isAir() || Blocks.BEDROCK.equals(state.getBlock())) return true;
            this.targets ??= new Map();
            this.targets.set(key, state.getBlock());
            if (this.targets.size > 128) this.targets.delete(this.targets.keys().next().value);
        }
        // Count only time spent attacking. Re-aiming and walking must not exhaust the budget.
        const tick = Player.getPlayer()?.tickCount;
        const budget = Number.isFinite(interval) ? Math.max(1, interval) : 1;
        if (this.lastTick != null && tick > this.lastTick) this.activeTicks += Math.min(budget, tick - this.lastTick);
        this.lastTick = tick;
        this.lastAttempt = now;
        // Missing speed stats can yield estimates of several hours for a single block.
        if (Number.isFinite(expectedTicks)) this.timeoutTicks = Math.max(this.timeoutTicks, Math.min(1200, 3 * expectedTicks));
        if (this.reported || this.activeTicks < this.timeoutTicks) return true;
        this.reported = true;

        const run = this.run;
        this.owner.emitFailsafe('Blocks Not Breaking', `No block breaks confirmed after ${Math.round(this.activeTicks / 20)}s of mining at ${x}, ${y}, ${z}.`, {
            x,
            y,
            z,
            activeTicks: this.activeTicks,
            timeoutTicks: this.timeoutTicks,
        });
        return this.owner.enabled && this.owner.failsafeRun === run;
    }
}

import { VoidgloomGear } from './VoidgloomGear';

export class AtonedHorrorGear extends VoidgloomGear {
    constructor(config) {
        super(config);
        this.reset();
    }

    reset() {
        this.pending = null;
        this.heldSlot = -1;
        this.nextUseAt = 0;
        this.healthAt = 0;
        this.blockedUntil = 0;
        this.samples = [];
        this.reason = '';
    }

    readVitals(text) {
        const previous = this.healthAt;
        super.readVitals(text);
        if (!this.config.healing || this.healthAt === previous) return;
        const tick = Number(World.getTime());
        this.samples = this.samples.filter((sample) => tick >= sample.tick && tick - sample.tick <= 10);
        this.samples.push({ tick, health: this.health });
    }

    heal(now) {
        return this.config.healing && this.support(now);
    }

    chooseAbility(now) {
        if (this.pending && now >= this.deadline) {
            this.reason = this.pending.key + ' timeout';
            this.blockedUntil = Math.max(this.blockedUntil, now + 500);
            return false;
        }
        if (now - this.healthAt >= 2500) {
            this.reason = 'stale health';
            return false;
        }
        if (this.health >= 0.85 || this.health <= 0) return false;
        if (now < this.blockedUntil) {
            this.reason = 'use blocked';
            return false;
        }
        const tick = Number(World.getTime());
        const rapidDrop = this.samples.some((sample) => tick - sample.tick <= 10 && sample.health - this.health >= 0.16);
        const urgent = this.health < 0.45 || (this.health < 0.59 && (rapidDrop || this.pending?.key === 'sword'));
        const previous = this.pending?.key;
        if (!this.tryHeal(now, urgent)) return false;
        // A rejected slot change can keep rescheduling the click. Bound the entire attempt.
        if (this.pending && this.pending.key !== previous) this.deadline = this.pending.readyAt + 750;
        this.heldSlot = this.pending?.slot ?? Player.getHeldItemIndex();
        this.reason = this.pending ? 'preparing ' + this.pending.key : 'used ' + this.lastUsedKey;
        return true;
    }
}

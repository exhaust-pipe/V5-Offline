import { findAbilitySlot } from '../../../utils/slayer/VoidgloomItems';
import { VoidgloomGear } from './VoidgloomGear';

const WANDS = ['Wand of Atonement', 'Wand of Restoration', 'Wand of Mending', 'Wand of Healing'];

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
        this.manaAt = 0;
        this.samples = [];
        this.reason = '';
    }

    readVitals(text) {
        const previous = this.healthAt;
        const swordCooldown = this.cooldowns.sword;
        super.readVitals(text);
        if (this.cooldowns.sword !== swordCooldown) this.emptyUntil = this.cooldowns.sword;
        if (!this.config.healing || this.healthAt === previous) return;
        const tick = Number(World.getTime());
        this.samples = this.samples.filter((sample) => tick >= sample.tick && tick - sample.tick <= 10);
        this.samples.push({ tick, health: this.health });
    }

    heal(now) {
        return this.config.healing && this.support(now);
    }

    chooseAbility(now) {
        this.reason = '';
        if (this.pending && now >= this.deadline) {
            this.reason = this.pending.key + ' timeout';
            this.blockedUntil = Math.max(this.blockedUntil, now + 500);
            return false;
        }
        if (now - this.healthAt >= 2500 || now - this.manaAt >= 3000) {
            this.reason = 'stale vitals';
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
        if (urgent && this.tryHeal(now, 'sword', ['Zombie Sword'], 900, 35)) return true;
        return this.tryHeal(now, 'wand', WANDS, 6000, 50);
    }

    tryHeal(now, key, names, cooldown, mana) {
        if (now < (this.cooldowns[key] || 0)) {
            this.reason ||= key === 'sword' && now < this.emptyUntil ? 'no sword charges' : key + ' cooldown';
            return false;
        }
        const slot = findAbilitySlot(...names);
        const continuing = this.pending?.key === key;
        if (!this.use(now, key, () => slot, cooldown, mana)) {
            this.reason ||= slot < 0 ? 'missing ' + key : 'insufficient mana for ' + key;
            return false;
        }
        // A rejected slot change can keep rescheduling the click. Bound the entire attempt.
        if (this.pending && !continuing) this.deadline = this.pending.readyAt + 750;
        this.heldSlot = slot;
        this.reason = (this.pending ? 'preparing ' : 'used ') + key;
        return true;
    }
}

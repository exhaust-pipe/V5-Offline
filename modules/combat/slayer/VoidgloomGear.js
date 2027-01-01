import { SlayerGear } from '../../../utils/slayer/SlayerGear';
import { findAbilitySlot, SOULCRY_COOLDOWN_MS, soulcrySlot } from '../../../utils/slayer/SlayerItems';

const SUMMON_CONFIRM_MS = 2000;
const MAX_SUMMON_CLICKS = 2;

export class VoidgloomSummons {
    constructor() {
        this.count = 0;
        this.missingSince = null;
        this.lastScan = null;
        this.retryAt = 0;
        this.ignoreUntil = 0;
        this.newShield();
    }

    newShield() {
        this.active = this.count > 0;
        this.clicks = 0;
        this.recalled = false;
        this.confirmUntil = 0;
    }

    onChat(message, now) {
        if (/^You have spawned your\b/i.test(message)) {
            this.active = true;
            this.recalled = false;
            this.confirmUntil = 0;
            this.missingSince = null;
            this.ignoreUntil = 0;
        } else if (/^(?:The Seraph recalled your|You have despawned your)\b/i.test(message)) {
            this.active = false;
            this.recalled = /^The Seraph/i.test(message);
            this.count = 0;
            this.confirmUntil = 0;
            this.missingSince = null;
            this.ignoreUntil = now + 500;
            this.retryAt = now + 1500;
        } else if (/^Not enough mana to summon\b/i.test(message)) {
            this.confirmUntil = 0;
            this.retryAt = now + 3000;
        }
    }

    observe(count, now) {
        const paused = this.lastScan !== null && now - this.lastScan > 250;
        if (paused && this.confirmUntil > this.lastScan) {
            this.confirmUntil += now - this.lastScan;
            this.retryAt = this.confirmUntil;
        }
        // Only infer a death from disappearing labels if we actually saw the summons.
        if (count && !this.recalled && now >= this.ignoreUntil) {
            this.count = count;
            this.active = true;
            this.confirmUntil = 0;
            this.missingSince = null;
        } else if (this.count) {
            if (paused) this.missingSince = null;
            this.missingSince ??= now;
            if (now - this.missingSince >= 1000) {
                this.count = 0;
                this.active = false;
            }
        }
        this.lastScan = now;
    }

    get status() {
        if (this.active) return this.count ? 'Active (' + this.count + ')' : 'Active';
        if (this.recalled) return 'Recalled';
        if (Date.now() < this.confirmUntil) return 'Confirming';
        return 'Inactive';
    }
}

export class VoidgloomGear extends SlayerGear {
    summon(now, tracker) {
        const souls = tracker.summons;
        if (!souls || !tracker.hits || tracker.lastHitAt !== now || souls.active || souls.recalled || souls.clicks >= MAX_SUMMON_CLICKS) return false;
        if (now < souls.retryAt || now < this.manaBlockedUntil || now < this.nextUseAt || now < (this.cooldowns.summon || 0)) return false;
        if (this.config.healing && this.healthRatio(now) < 0.45) return false;
        const busy = this.use(now, 'summon', () => findAbilitySlot('Reaper Scythe', 'Summoning Ring', 'Necromancer Sword'), 1500);
        if (!busy) souls.retryAt = now + 1500;
        else if (!this.pending) {
            souls.clicks++;
            souls.confirmUntil = now + SUMMON_CONFIRM_MS;
            souls.retryAt = souls.confirmUntil;
        }
        return busy;
    }

    useOffense(now, distance, tracker, health) {
        if (this.config.shortbow && tracker.hits) return false;
        if (this.config.soulcry && this.use(now, 'soulcry', () => soulcrySlot(this.config.combatSlot), SOULCRY_COOLDOWN_MS, 200, true)) return true;
        if (this.config.buffs && !tracker.hits && distance < 4.5 && health >= 0.6) {
            if (this.use(now, 'tuba', () => findAbilitySlot('Weird Tuba'), 20100, 200)) return true;
            if (this.use(now, 'veil', () => findAbilitySlot('Fire Veil Wand'), 5100, 150)) return true;
        }
        return false;
    }
}

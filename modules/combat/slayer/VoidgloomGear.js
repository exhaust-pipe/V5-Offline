import { SlayerGear } from '../../../utils/slayer/SlayerGear';
import { findAbilitySlot, pauseMelee, SOULCRY_COOLDOWN_MS, soulcrySlot } from '../../../utils/slayer/SlayerItems';

export class VoidgloomGear extends SlayerGear {
    summon(now, tracker) {
        if (!this.config.summons || !tracker.hits || this.summonAttemptRound === tracker.shieldRound) return false;
        // Shift + right-click opens soul management. Finish this action before entering melee.
        if (now < this.manaBlockedUntil) return false;
        if (now < this.nextUseAt || now < (this.cooldowns.summon || 0)) {
            pauseMelee();
            return true;
        }
        const busy = this.use(now, 'summon', () => findAbilitySlot('Reaper Scythe', 'Summoning Ring', 'Necromancer Sword'), 1500);
        if (!busy || !this.pending) this.summonAttemptRound = tracker.shieldRound;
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

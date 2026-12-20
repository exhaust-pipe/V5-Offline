import { findAbilitySlot, findDeployableSlot, pauseMelee, SOULCRY_COOLDOWN_MS, soulcrySlot } from '../../../utils/slayer/VoidgloomItems';
import { ensureHeldSlot, getAbilityCosts } from '../../../utils/player/Inventory';
import { getCurrentMana, getManaStatus, getVitalityStatus } from '../../../utils/Utils';

const swordSlot = () => findAbilitySlot('Zombie Sword');
const wandSlot = () => findAbilitySlot('Wand of Atonement', 'Wand of Restoration', 'Wand of Mending', 'Wand of Healing');
const vitalityCost = (costs, max) => (costs.vitalityPercent ? (costs.vitality * max) / 100 : costs.vitality);

export class VoidgloomGear {
    constructor(config) {
        this.config = config;
        this.cooldowns = {};
        this.summonAttemptRound = 0;
        this.healthAt = 0;
        this.manaBlockedUntil = 0;
        this.lastVitalityUse = 0;
        this.pending = null;
        this.nextUseAt = 0;
        this.lastUsedKey = null;
    }

    readVitals(text) {
        const now = Date.now();
        const raw = text.replace(/,/g, '');
        const hp = raw.match(/(\d+)\s*\/\s*(\d+)\s*[❤\uE000\uE010]/);
        if (hp && Number(hp[2]) > 0) {
            this.health = Number(hp[1]) / Number(hp[2]);
            this.healthAt = now;
        }
        if (/not enough mana/i.test(raw)) this.manaBlockedUntil = now + 1500;
    }

    healthRatio(now) {
        if (now - this.healthAt < 2500) return this.health;
        const player = Player.getPlayer();
        return player.getHealth() / player.getMaxHealth();
    }

    canSpend(cost, now, mana = getManaStatus(now)) {
        const available = mana ? mana.current + mana.overflow : getCurrentMana();
        return now >= this.manaBlockedUntil && (available === null || available >= cost);
    }

    resourceIssue(now, key, costs, defaultMana) {
        const requiresVitality = key === 'sword' || key === 'wand' || key === 'orb';
        if (requiresVitality && costs.vitality === null) return 'unknown vitality cost';
        if (key === 'orb' && costs.mana === null) return 'unknown mana cost';
        if (costs.vitality > 0) {
            const vitality = getVitalityStatus(now);
            if (!vitality) return 'stale vitality';
            // A second item must not spend the same pre-click balance.
            if (vitality.at <= this.lastVitalityUse || now < vitality.blockedUntil) return 'waiting for vitality';
            const remaining = vitality.current - vitalityCost(costs, vitality.max);
            if (remaining < 0) return 'insufficient vitality';
            if (key === 'orb' && this.config.healing && this.healthRatio(now) < 0.85) {
                const slot = swordSlot();
                if (slot >= 0) {
                    const sword = getAbilityCosts(Player.getInventory().getStackInSlot(slot));
                    if (sword.vitality > 0 && remaining < vitalityCost(sword, vitality.max)) return 'reserving emergency heal';
                }
            }
        }
        let required = costs.mana ?? defaultMana;
        if (required > 0) {
            const mana = getManaStatus(now);
            if (!mana && (costs.manaPercent || costs.vitality !== null)) return 'stale mana';
            if (costs.manaPercent) required = (required * mana.max) / 100;
            if (!this.canSpend(required, now, mana)) return 'insufficient mana';
        }
        return '';
    }

    itemDelay(key, alreadyHeld = false) {
        if (this.config.type === 'Enderman' && (key === 'sword' || key === 'wand')) return alreadyHeld ? 0 : this.config.clickDelay() / 2;
        return this.config.clickDelay();
    }

    prepareClick(now, key, slot) {
        const scheduled = this.pending?.key === key && this.pending.slot === slot;
        if (key === 'soulcry') {
            if (!scheduled) this.pending = { key, slot, readyAt: now + this.config.clickDelay(), keepAttacking: true };
            if (now < this.pending.readyAt) return false;
            pauseMelee();
            // Give Minecraft one tick to release attack and synchronize the katana slot before using it.
            if (!ensureHeldSlot(slot) || this.pending.keepAttacking) {
                this.pending.keepAttacking = false;
                return false;
            }
        } else {
            pauseMelee();
            const held = ensureHeldSlot(slot);
            if (!held || !scheduled) this.pending = { key, slot, readyAt: now + this.itemDelay(key, held) };
            if (!held || now < this.pending.readyAt) return false;
        }
        if (key === 'summon' && Player.isSneaking()) return false;
        return !Player.getPlayer().isUsingItem() && !Client.getMinecraft().gameMode.isDestroying();
    }

    use(now, key, getSlot, cooldown, defaultMana = 0) {
        if (now < (this.cooldowns[key] || 0)) {
            this.reason ||= key + ' cooldown';
            return false;
        }
        const slot = getSlot();
        const item = slot < 0 ? null : Player.getInventory().getStackInSlot(slot);
        const costs = item && getAbilityCosts(item);
        const issue = item ? this.resourceIssue(now, key, costs, defaultMana) : 'missing';
        if (issue) {
            this.reason ||= issue === 'missing' ? 'missing ' + key : issue + ' for ' + key;
            if (this.pending?.key === key) this.pending = null;
            this.cooldowns[key] = now + 500;
            return false;
        }
        if (this.prepareClick(now, key, slot)) {
            Client.rightClick();
            if (costs.vitality > 0) this.lastVitalityUse = Date.now();
            this.pending = null;
            this.lastUsedKey = key;
            this.nextUseAt = now + this.itemDelay(key);
            this.cooldowns[key] = now + cooldown;
        }
        return true;
    }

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

    support(now, distance, tracker, defensive = false) {
        if (now < this.nextUseAt) {
            if (this.lastUsedKey === 'soulcry') return false;
            pauseMelee();
            return true;
        }
        this.reason = '';
        const busy = this.chooseAbility(now, distance, tracker, defensive);
        if (!busy) this.pending = null;
        return busy && !this.pending?.keepAttacking;
    }

    tryHeal(now, urgent) {
        if (urgent && this.use(now, 'sword', swordSlot, 900)) return true;
        return this.use(now, 'wand', wandSlot, 6000);
    }

    chooseAbility(now, distance, tracker, defensive) {
        const health = this.healthRatio(now);
        if (this.config.healing && health > 0 && health < 0.85 && this.tryHeal(now, health < 0.45)) return true;
        if (distance > 12) return false;
        if (this.config.deploy && this.use(now, 'orb', findDeployableSlot, 60000)) return true;
        if (defensive) return false;
        if (this.config.soulcry && this.use(now, 'soulcry', () => soulcrySlot(this.config.combatSlot), SOULCRY_COOLDOWN_MS, 200)) return true;
        if (this.config.buffs && !tracker.hits && distance < 4.5 && health >= 0.6) {
            if (this.use(now, 'tuba', () => findAbilitySlot('Weird Tuba'), 20100, 200)) return true;
            if (this.use(now, 'veil', () => findAbilitySlot('Fire Veil Wand'), 5100, 150)) return true;
        }
        return false;
    }
}

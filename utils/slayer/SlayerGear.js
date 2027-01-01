import { ensureHeldSlot, useItem } from '../player/Actions';
import { findAbilitySlot, pauseMelee } from './SlayerItems';
import { deployableReady, findDeployableSlot } from './SlayerDeployable';
import { getAbilityCosts } from '../player/Inventory';
import { getCurrentMana, getManaStatus, getVitalityStatus } from '../Utils';

const swordSlot = () => findAbilitySlot('Zombie Sword');
const wandSlot = () => findAbilitySlot('Wand of Atonement', 'Wand of Restoration', 'Wand of Mending', 'Wand of Healing');
const vitalityCost = (costs, max) => (costs.vitalityPercent ? (costs.vitality * max) / 100 : costs.vitality);

export class SlayerGear {
    constructor(config) {
        this.config = config;
        this.cooldowns = {};
        this.healthAt = 0;
        this.manaBlockedUntil = 0;
        this.lastVitalityUse = 0;
        this.pending = null;
        this.nextUseAt = 0;
        this.resumeMelee = false;
        this.reason = '';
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
        if (key === 'sword' || key === 'wand') return alreadyHeld ? 0 : this.config.clickDelay() / 2;
        return this.config.clickDelay();
    }

    prepareClick(now, key, slot, weapon) {
        const scheduled = this.pending?.key === key && this.pending.slot === slot;
        if (weapon) {
            if (!scheduled) this.pending = { key, slot, readyAt: now + this.config.clickDelay(), keepAttacking: true };
            if (now < this.pending.readyAt) return false;
            pauseMelee();
            // Give Minecraft one tick to release attack and synchronize the weapon slot before using it.
            if (!ensureHeldSlot(slot) || this.pending.keepAttacking) {
                this.pending.keepAttacking = false;
                return false;
            }
        } else {
            pauseMelee();
            const held = ensureHeldSlot(slot);
            if (!scheduled) this.pending = { key, slot, readyAt: now + this.itemDelay(key, held) };
            if (!held || now < this.pending.readyAt) return false;
        }
        if (key === 'summon' && Player.isSneaking()) return false;
        return !Player.getPlayer().isUsingItem() && !Client.getMinecraft().gameMode.isDestroying();
    }

    use(now, key, getSlot, cooldown, defaultMana = 0, weapon = false) {
        if (now < (this.cooldowns[key] || 0)) {
            this.reason ||= key + ' cooldown';
            return false;
        }
        // A rejected hotbar change must not suspend attacks for the rest of the fight.
        if (this.pending?.key === key && now >= this.pending.readyAt + 750) {
            this.reason = key + ' timeout';
            this.pending = null;
            this.cooldowns[key] = now + 500;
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
        if (this.prepareClick(now, key, slot, weapon)) {
            useItem();
            if (costs.vitality > 0) this.lastVitalityUse = Date.now();
            this.pending = null;
            this.resumeMelee = weapon;
            this.nextUseAt = now + this.itemDelay(key);
            this.cooldowns[key] = now + cooldown;
        }
        this.reason = (this.pending ? 'preparing ' : 'used ') + key;
        return true;
    }

    support(now, distance, tracker, defensive = false) {
        if (now < this.nextUseAt) {
            if (this.resumeMelee) return false;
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
        if (this.config.deploy && !defensive && deployableReady(now) && this.use(now, 'orb', findDeployableSlot, 2000)) return true;
        return !defensive && this.useOffense(now, distance, tracker, health);
    }

    useOffense() {
        return false;
    }
}

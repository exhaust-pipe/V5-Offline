import { findAbilitySlot, findDeployableSlot, pauseMelee, SOULCRY_COOLDOWN_MS, soulcrySlot } from '../../../utils/slayer/VoidgloomItems';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { getCurrentMana } from '../../../utils/Utils';

export class VoidgloomGear {
    constructor(config) {
        this.config = config;
        this.cooldowns = {};
        this.summonAttemptRound = 0;
        this.healthAt = 0;
        this.manaAt = 0;
        this.blockedUntil = 0;
        this.pending = null;
        this.nextUseAt = 0;
        this.lastUsedKey = null;
    }

    readVitals(text) {
        const now = Date.now();
        const raw = text.replace(/,/g, '');
        const hp = raw.match(/(\d+)\s*\/\s*(\d+)\s*[❤\uE000]/);
        if (hp && Number(hp[2]) > 0) {
            this.health = Number(hp[1]) / Number(hp[2]);
            this.healthAt = now;
        }
        const mana = raw.match(/(\d+)\s*\/\s*(\d+)\s*[✎\uE003](?:\s*Mana)?(?:\s+(\d+)\s*[ʬ\uE017])?/i);
        if (mana && Number(mana[2]) > 0) {
            this.mana = Number(mana[1]) + Number(mana[3] || 0);
            this.maxMana = Number(mana[2]);
            this.manaAt = now;
        }
        const charges = raw.match(/charges?\s*:?\s*(\d+)\s*\/\s*\d+|(\d+)\s*\/\s*\d+\s*charges?/i);
        if (charges && Number(charges[1] || charges[2]) === 0 && /zombie sword/i.test(Player.getHeldItem()?.getName())) this.cooldowns.sword = now + 2000;
        if (/not enough mana/i.test(raw)) this.blockedUntil = now + 1500;
    }

    healthRatio(now) {
        if (now - this.healthAt < 2500) return this.health;
        const player = Player.getPlayer();
        return player.getHealth() / player.getMaxHealth();
    }

    canSpend(cost, now) {
        const mana = now - this.manaAt < 3000 ? this.mana : getCurrentMana();
        return now >= this.blockedUntil && (mana === null || mana >= cost);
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

    use(now, key, getSlot, cooldown, mana = 0) {
        if (now < (this.cooldowns[key] || 0) || now < this.blockedUntil) return false;
        const slot = getSlot();
        if (slot < 0) {
            this.cooldowns[key] = now + 500;
            return false;
        }
        const item = Player.getInventory().getStackInSlot(slot);
        if (!item) return false;
        const lore = (item.getLore() || []).map((line) => ChatLib.removeFormatting(String(line))).join('\n');
        const cost = lore.replace(/,/g, '').match(/mana cost:\s*(\d+)(%?)/i);
        if (cost) mana = cost[2] ? (Number(cost[1]) * (this.maxMana || 0)) / 100 : Number(cost[1]);
        if (!this.canSpend(mana, now)) {
            this.cooldowns[key] = now + 500;
            return false;
        }
        if (this.prepareClick(now, key, slot)) {
            Client.rightClick();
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
        if (now < this.nextUseAt || now < (this.cooldowns.summon || 0) || now < this.blockedUntil) {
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
        const busy = this.chooseAbility(now, distance, tracker, defensive);
        if (!busy) this.pending = null;
        return busy && !this.pending?.keepAttacking;
    }

    chooseAbility(now, distance, tracker, defensive) {
        const health = this.healthRatio(now);
        if (this.config.healing) {
            if (health < 0.45 && this.use(now, 'sword', () => findAbilitySlot('Zombie Sword'), 900, 35)) return true;
            if (
                health < 0.85 &&
                this.use(now, 'wand', () => findAbilitySlot('Wand of Atonement', 'Wand of Restoration', 'Wand of Mending', 'Wand of Healing'), 6000, 50)
            )
                return true;
        }
        if (distance > 12) return false;
        if (this.config.deploy && this.use(now, 'orb', findDeployableSlot, 60000, (this.maxMana || 0) * 0.5)) return true;
        if (defensive) return false;
        if (this.config.soulcry && this.use(now, 'soulcry', () => soulcrySlot(this.config.combatSlot), SOULCRY_COOLDOWN_MS, 200)) return true;
        if (this.config.buffs && !tracker.hits && distance < 4.5 && health >= 0.6) {
            if (this.use(now, 'tuba', () => findAbilitySlot('Weird Tuba'), 20100, 200)) return true;
            if (this.use(now, 'veil', () => findAbilitySlot('Fire Veil Wand'), 5100, 150)) return true;
        }
        return false;
    }
}

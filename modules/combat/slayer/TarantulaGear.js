import { skyblockItemId } from '../../../utils/BazaarOrders';
import { angleToPlayer } from '../../../utils/Math';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Rotations } from '../../../utils/player/Rotations';
import { SlayerGear } from '../../../utils/slayer/SlayerGear';
import { findAbilitySlot } from '../../../utils/slayer/SlayerItems';
import { CombatBot } from '../CombatBot';

const isBow = (item) => item && item.type.getRegistryName() === 'minecraft:bow';
const BOW_AIM_COS = Math.cos((1.5 * Math.PI) / 180);
const GROUP_AIM_COS = Math.cos((0.5 * Math.PI) / 180);

function findBow(combatSlot) {
    const inventory = Player.getInventory();
    if (!inventory) return null;
    let best = null;
    for (let slot = 0; slot < 9; slot++) {
        if (slot === combatSlot) continue;
        const item = inventory.getStackInSlot(slot);
        if (!isBow(item)) continue;
        const name = ChatLib.removeFormatting(item.getName());
        const id = skyblockItemId(item);
        const lore = ChatLib.removeFormatting((item.getLore() || []).join('\n'));
        const cooldown = lore.match(/Shot Cooldown:\s*([\d.]+)s/i);
        const mosquito = id === 'MOSQUITO_BOW' || /mosquito shortbow/i.test(name);
        const spider = id === 'SCORPION_BOW' || /spider shortbow/i.test(name);
        const short = mosquito || spider || !!cooldown || /shortbow|terminator/i.test(name) || /\bshortbow\b/i.test(lore);
        const damage = (mosquito ? 3 : spider ? 2 : 1) * (/\bduplex\b/i.test(lore) ? 2 : 1);
        const bow = { slot, name, short, damage, cooldown: short ? (Number(cooldown?.[1]) || 0.5) * 1000 : 0 };
        if (!best || (short && !best.short) || (short === best.short && damage > best.damage)) best = bow;
    }
    return best;
}

export class TarantulaGear extends SlayerGear {
    useOffense(now, distance, tracker) {
        if (!this.config.slam || !tracker.slamAim || now < this.cooldowns.slam) return false;
        const slot = findAbilitySlot("Giant's Sword");
        if (slot < 0) return false;
        Rotations.lookAtVector(tracker.slamAim, { ...this.config.bossRotation, precision: 1 });
        if (angleToPlayer(tracker.slamAim).yawAbs > 10) return true;
        return this.use(now, 'slam', () => slot, 30000, 100);
    }

    hotbarIssue(weapon) {
        if (isBow(weapon)) return 'Select a melee weapon for the Slayer Weapon Slot.';
        if (this.config.eggHealth && !findBow(this.config.combatSlot)) return 'Tier III-V requires a bow in another hotbar slot.';
    }

    releaseBow() {
        if (this.drawStarted) Client.setKey('rightclick', false);
        this.drawStarted = 0;
    }

    putAwayBow() {
        this.releaseBow();
        this.bow = null;
        this.drawFailedUntil = 0;
    }

    equipBow(now, eggsReady) {
        const firstSwap = !this.bow;
        if (this.bow) {
            const item = Player.getInventory().getStackInSlot(this.bow.slot);
            if (!isBow(item) || ChatLib.removeFormatting(item.getName()) !== this.bow.name) this.putAwayBow();
        }
        this.bow ??= findBow(this.config.combatSlot);
        if (!this.bow) return false;
        this.bow.held = ensureHeldSlot(this.bow.slot);
        // The first switch straight from melee to live sacs has already waited for the click delay.
        if (!this.bow.held && !(firstSwap && eggsReady)) {
            this.cooldowns.bow = Math.max(this.cooldowns.bow || 0, now + this.config.clickDelay());
        }
        return true;
    }

    aimBow(point, fire, now, grouped = false) {
        const player = Player.getPlayer();
        const eye = player.getEyePosition();
        // Full-draw arrows start just below the eyes and fall 0.05 blocks/tick².
        const ticks = eye.distanceTo(point) / 3;
        const aim = point.add(0, Math.min(0.8, 0.1 + 0.025 * ticks * (ticks - 1)), 0);
        Rotations.lookAtVector(aim, { ...this.config.bossRotation, precision: 0.25 });
        if (!this.bow.held || !fire || now < this.cooldowns.bow || now < this.drawFailedUntil) {
            this.releaseBow();
            return false;
        }
        // A missing arrow or a rejected use must not leave the use key held down.
        if (this.drawStarted && !player.isUsingItem() && now - this.drawStarted > 500) {
            this.releaseBow();
            this.drawFailedUntil = now + 1500;
            return false;
        }
        // Yaw is undefined for sacs directly overhead after a jump onto the player.
        const direction = aim.subtract(eye).normalize();
        if (player.getLookAngle().dot(direction) < (grouped ? GROUP_AIM_COS : BOW_AIM_COS)) return false;
        if (this.bow.short) {
            if (player.isUsingItem()) return false;
            CombatBot.clickMouse(now, 100);
        } else {
            if (!this.drawStarted) {
                if (player.isUsingItem()) return false;
                Client.setKey('rightclick', true);
                this.drawStarted = now;
                return false;
            }
            if (player.getTicksUsingItem() < 20) return false;
            this.releaseBow();
        }
        this.cooldowns.bow = now + Math.max(this.config.clickDelay(), this.bow.cooldown);
        return true;
    }
}

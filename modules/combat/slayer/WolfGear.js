import { SlayerGear } from '../../../utils/slayer/SlayerGear';

const SMASH_COOLDOWN_MS = 2000;

function smashSlot(slot) {
    const item = Player.getInventory()?.getStackInSlot(slot);
    if (!item) return -1;
    if (/\b(?:Edible Mace|Shaman Sword|Pooch Sword)\b/i.test(ChatLib.removeFormatting(item.getName()))) return slot;
    return (item.getLore() || []).some((line) => /\bME SMASH HEAD\b/i.test(ChatLib.removeFormatting(String(line)))) ? slot : -1;
}

export class WolfGear extends SlayerGear {
    useOffense(now) {
        if (!this.config.smash) return false;
        const busy = this.use(now, 'smash', () => smashSlot(this.config.combatSlot), SMASH_COOLDOWN_MS, 150, true);
        if (busy && !this.pending) this.smashUsedAt = now;
        return busy;
    }

    onChat(message) {
        if (this.smashUsedAt == null) return;
        const removed = message.match(/^\W*Removed\s+(\d+)\W+Bloodfrenzy!$/i);
        if (!removed && !/^\W*No Wolf Slayer Boss found!$/i.test(message)) return;
        // Extend the cooldown measured from the click so chat latency doesn't add another delay.
        const readyAt = this.smashUsedAt + (1 + Number(removed?.[1] || 0)) * SMASH_COOLDOWN_MS;
        this.cooldowns.smash = Math.max(this.cooldowns.smash, readyAt);
        this.smashUsedAt = null;
    }
}

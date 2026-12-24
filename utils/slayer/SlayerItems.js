import { findItemInHotbar } from '../player/Inventory';

export const SOULCRY_COOLDOWN_MS = 4000;

export function pauseMelee() {
    Client.setKey('leftclick', false);
    // Releasing the key doesn't clear individual attacks already queued by Combat Bot.
    const attack = Client.getMinecraft().options.keyAttack;
    while (attack.consumeClick()) {}
}

export function findAbilitySlot(...names) {
    for (const name of names) {
        const slot = findItemInHotbar(name);
        if (slot !== -1) return slot;
    }
    return -1;
}

export function findDeployableSlot() {
    return findAbilitySlot('Power Orb', 'Flare');
}

function hasSoulcry(item) {
    if (!item) return false;
    const name = ChatLib.removeFormatting(item.getName());
    if (!/katana/i.test(name)) return false;
    return (
        /\b(?:Voidedge|Vorpal|Atomsplit) Katana\b/i.test(name) ||
        (item.getLore() || []).some((line) => /\bSoulcry\b/i.test(ChatLib.removeFormatting(String(line))))
    );
}

export function soulcrySlot(preferred = -1) {
    const inventory = Player.getInventory();
    if (!inventory) return -1;
    if (preferred >= 0 && hasSoulcry(inventory.getStackInSlot(preferred))) return preferred;
    for (let slot = 0; slot < 9; slot++) {
        if (slot !== preferred && hasSoulcry(inventory.getStackInSlot(slot))) return slot;
    }
    return -1;
}

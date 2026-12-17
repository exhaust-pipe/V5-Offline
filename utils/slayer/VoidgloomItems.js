import { findItemInHotbar } from '../player/Inventory';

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

export function readyKatanaSlot(preferred = -1) {
    const inventory = Player.getInventory();
    if (!inventory) return -1;
    const preferredItem = preferred >= 0 ? inventory.getStackInSlot(preferred) : null;
    const slot = preferredItem && /katana/i.test(preferredItem.getName()) ? preferred : findItemInHotbar('Katana');
    const item = slot === -1 ? null : inventory.getStackInSlot(slot);
    return item && item.getType().getRegistryName() === 'minecraft:diamond_sword' ? slot : -1;
}

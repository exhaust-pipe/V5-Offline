import { chat } from '../Chat';
import { DataComponents } from '../Constants';
import { ServerboundContainerClosePacket } from '../Packets';
import { guardWorldCallback, ScheduleTask } from '../ScheduleTask';
import { expectGui, protectedHotbarSlots, recordInventoryClick, recordSelection } from './ExpectedActions';
import { Rotations } from './Rotations';

export const stripItemFormatting = (text) => (typeof text === 'string' ? ChatLib.removeFormatting(text) : text);

export function toolId(item) {
    if (!item) return null;
    const data = item.toMC().get(DataComponents.CUSTOM_DATA);
    return String(data?.copyTag()?.getStringOr('id', '') || item.getType().getRegistryName());
}

export function getAbilityCosts(item) {
    const lore = (item?.getLore() || [])
        .map((line) => stripItemFormatting(String(line)))
        .join('\n')
        .replace(/,/g, '');
    const mana = lore.match(/^\s*Mana\s+Cost\s*:\s*(\d+(?:\.\d+)?)\s*(%?)/im);
    const vitality = lore.match(/^\s*Vitality\s+Cost\s*:\s*(\d+(?:\.\d+)?)\s*(%?)/im);
    return {
        mana: mana ? Number(mana[1]) : null,
        manaPercent: mana?.[2] === '%',
        vitality: vitality ? Number(vitality[1]) : null,
        vitalityPercent: vitality?.[2] === '%',
    };
}

const itemNameMatches = (item, target, exact = false) => {
    const name = stripItemFormatting(item?.getName?.());
    if (!name) return false;
    return exact ? name.toLowerCase() === target.toLowerCase() : name.toLowerCase().includes(target.toLowerCase());
};

export function findFirstItem(inventory, name, exact = false) {
    if (!inventory) return -1;
    for (let slot = 0; slot < inventory.getSize(); slot++) {
        if (itemNameMatches(inventory.getStackInSlot(slot), name, exact)) return slot;
    }
    return -1;
}

export function findAllItems(inventory, name) {
    const slots = [];
    if (!inventory) return slots;
    for (let slot = 0; slot < inventory.getSize(); slot++) {
        if (itemNameMatches(inventory.getStackInSlot(slot), name)) slots.push(slot);
    }
    return slots;
}

export function findItemInHotbar(name) {
    const inventory = Player.getInventory();
    if (!inventory) return -1;
    for (let slot = 0; slot < Math.min(inventory.getSize(), 9); slot++) {
        if (itemNameMatches(inventory.getStackInSlot(slot), name)) return slot;
    }
    return -1;
}

export function findPhoneSlot(inventory, reserved, avoid = []) {
    const protectedSlots = protectedHotbarSlots(reserved);
    let occupied = -1;
    let fallback = -1;
    for (let slot = 0; slot < 9; slot++) {
        if (protectedSlots.has(slot)) continue;
        const item = inventory.getStackInSlot(slot);
        if (!item) return slot;
        if (fallback < 0) fallback = slot;
        if (occupied < 0 && !avoid.some((name) => itemNameMatches(item, name))) occupied = slot;
    }
    return occupied < 0 ? fallback : occupied;
}

export function clickSlot(slot, shift = false, button = 'LEFT') {
    const container = Player.getContainer();
    if (!container || slot < 0) {
        chat('ClickSlot failed due to no container');
        return false;
    }
    if (slot == null || slot >= (container.getItems()?.length ?? 0)) {
        chat('ClickSlot failed due to invalid slot');
        return false;
    }
    recordInventoryClick(slot);
    container.click(slot, shift, button);
    return true;
}

export function clickItem(name, shift, button, displayName = true, exact = false) {
    const items = Player.getContainer()?.getItems();
    if (!items) return false;

    for (let slot = 0; slot < items.length; slot++) {
        const item = items[slot];
        if (!item) continue;
        const itemName = displayName ? ChatLib.removeFormatting(String(item.getName())) : String(item.type?.getRegistryName?.() || '');
        const matches = exact ? itemName.toLowerCase() === name.toLowerCase() : itemName.toLowerCase().includes(name.toLowerCase());
        if (matches) return clickSlot(slot, shift, button);
    }
    return false;
}

export const clickItems = (names, shift, button, displayName, exact) =>
    Array.isArray(names) && names.some((name) => clickItem(name, shift, button, displayName, exact));

export function openInventory(owner) {
    const player = Player.getPlayer();
    if (!player) return;
    expectGui('InventoryScreen', owner);
    const screen = new net.minecraft.client.gui.screens.inventory.InventoryScreen(player);
    Client.setCurrentScreen(screen);
    return screen;
}

export function closeInventory() {
    const player = Player.getPlayer();
    if (!player) return;

    try {
        const containerId = Client.getMinecraft().player.containerMenu.containerId;
        if (containerId) Client.sendPacket(new ServerboundContainerClosePacket(containerId));
        Client.currentGui?.close();
        Client.getMinecraft().options.keyAttack.setDown(false);
    } catch (error) {
        console.error('V5 Caught error' + error + error.stack);
    }
}

export function setItemSlot(slot, owner = null) {
    if (!(slot >= 0 && slot <= 8) || Player.getHeldItemIndex() === slot) return;
    const select = () => {
        if (Player.getPlayer() && (typeof owner !== 'function' || owner())) ensureHeldSlot(slot);
    };
    ScheduleTask(owner && typeof owner !== 'function' ? owner.guardCallback(select) : guardWorldCallback(select));
}

// Combat needs a full tick between selecting a slot and using it, without leaving queued swaps after a phase change.
export function ensureHeldSlot(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot > 8) return false;
    const from = Player.getHeldItemIndex();
    if (from === slot) return true;
    Player.setHeldItemIndex(slot);
    recordSelection(from, slot);
    return false;
}

export function getGuiName() {
    const container = Player.getContainer();
    return container ? ChatLib.removeFormatting(String(container.getName())) : null;
}

// Compatibility facade for Offline modules written against the pre-5.2 inventory API.
export const Guis = {
    stripFormatting: stripItemFormatting,
    getInventory: () => Player.getInventory(),
    findFirst: (inventory, name) => findFirstItem(inventory, name),
    findAll: findAllItems,
    findItemInHotbar,
    findItemInInventory: (name) => findFirstItem(Player.getInventory(), name),
    closeInv: closeInventory,
    clickItem,
    clickSlot,
    clickItems,
    setItemSlot,
    getHeldItemStackSize: () => Player.getHeldItem()?.getStackSize?.() || 0,
    stopInGui: () => {
        if (getGuiName() == null) return;
        Client.stopMovement();
        Client.setKey('shift', false);
        Client.setKey('leftclick', false);
        Rotations.stop();
    },
    guiName: getGuiName,
};

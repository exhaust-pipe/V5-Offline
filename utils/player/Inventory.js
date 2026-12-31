import { chat } from '../Chat';
import { DataComponents } from '../Constants';
import { ServerboundContainerClosePacket } from '../Packets';
import { guardWorldCallback, ScheduleTask } from '../ScheduleTask';
import { notifyHotbarTransfer, openMenu, protectedHotbarSlots, recordInventoryClick, recordSelection } from './ExpectedActions';

export const stripItemFormatting = (text) => (typeof text === 'string' ? ChatLib.removeFormatting(text) : text);

export function toolId(item) {
    if (!item) return null;
    const data = item.toMC().get(DataComponents.CUSTOM_DATA);
    return String(data?.copyTag()?.getStringOr('id', '') || item.getType().getRegistryName());
}

const normalizeStatText = (text) =>
    String(text)
        .trim()
        .replace(/^[\u2600-\u27BF\uE000-\uF8FF]\s*/, '')
        .replace(/\s+/g, ' ')
        .toLowerCase();

export function parseLoreStats(lines) {
    const stats = new Map();
    for (const line of lines || []) {
        // CT's getString() returns only the first part, so a color change can hide the value.
        const text = stripItemFormatting(String(line?.getUnformattedText?.() ?? line?.getString?.() ?? line));
        const match = normalizeStatText(text).match(/^(?:([^:]+):\s*|costs )([+-]?\d+(?:,\d{3})*(?:\.\d+)?)([^(]*)/);
        if (!match) continue;
        const suffix = match[3].trim();
        let key = match[1]?.trim();
        if (!key) {
            // In an unlabeled "Costs" line the suffix is the only resource identifier.
            if (/^% of max mana\.?$/.test(suffix)) key = 'mana cost';
            else if (suffix === '\uE028') key = 'vitality cost';
            else continue;
        }
        const value = Number(match[2].replace(/,/g, ''));
        if (!stats.has(key) && Number.isFinite(value)) stats.set(key, { value, percent: suffix.startsWith('%') });
    }
    return stats;
}

const ITEM_STAT_CACHE_LIMIT = 16;
const itemStatCache = [];
const emptyStats = new Map();

register('worldUnload', () => {
    itemStatCache.length = 0;
});

function getCachedItemStats(item) {
    const stack = item?.toMC ? item.toMC() : item;
    const lore = stack?.get(DataComponents.LORE);
    if (!lore) return emptyStats;

    // The server can replace a stack without changing its lore, even in the same slot.
    const index = itemStatCache.findIndex((entry) => entry.lore === lore || lore.equals(entry.lore));
    if (index === 0) return itemStatCache[0].stats;
    const entry = index < 0 ? { lore, stats: parseLoreStats(lore.lines()) } : itemStatCache.splice(index, 1)[0];
    itemStatCache.unshift(entry);
    if (itemStatCache.length > ITEM_STAT_CACHE_LIMIT) itemStatCache.pop();
    return entry.stats;
}

export function getItemStat(item, name) {
    return getCachedItemStats(item).get(normalizeStatText(name))?.value ?? null;
}

export function getAbilityCosts(item) {
    const stats = getCachedItemStats(item);
    const cost = (name) => {
        const stat = stats.get(name);
        return stat && stat.value >= 0 ? stat : null;
    };
    const mana = cost('mana cost');
    const vitality = cost('vitality cost');
    return {
        mana: mana?.value ?? null,
        manaPercent: mana?.percent ?? false,
        vitality: vitality?.value ?? null,
        vitalityPercent: vitality?.percent ?? false,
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

// Keep each click on the caller's tick schedule. Restoration starts with the phone even when the hotbar slot was empty.
export function swapInventoryStep(backpack, hotbar, step, restoring = false, name = 'Abiphone') {
    if (!(Client.currentGui.get() instanceof net.minecraft.client.gui.screens.inventory.InventoryScreen)) return false;
    if (!Number.isInteger(backpack) || backpack < 9 || backpack > 35 || !Number.isInteger(hotbar) || hotbar < 36 || hotbar > 44) return false;
    const container = Player.getContainer();
    const carried = Player.getPlayer()?.containerMenu.getCarried();
    if (!container || !carried) return false;
    const source = restoring ? hotbar : backpack;
    const target = restoring ? backpack : hotbar;
    const matches = (item) => item && itemNameMatches(item, name);
    if (step === 0) {
        if (!carried.isEmpty() || !matches(container.getStackInSlot(source))) return false;
        if (!restoring && protectedHotbarSlots().has(hotbar - 36)) return false;
        return clickSlot(source);
    }
    if (container.getStackInSlot(source)) return false;
    if (step === 1) {
        if (carried.isEmpty() || !matches(Item.fromMC(carried))) return false;
        if (!restoring && protectedHotbarSlots().has(hotbar - 36)) {
            clickSlot(source);
            return false;
        }
        return clickSlot(target);
    }
    if (step !== 2) return false;
    const phone = container.getStackInSlot(target);
    if (!matches(phone)) return false;
    const returnedId = restoring && !carried.isEmpty() ? toolId(Item.fromMC(carried)) : null;
    if (!carried.isEmpty() && !clickSlot(source)) return false;
    if (restoring) notifyHotbarTransfer(hotbar - 36, toolId(phone), returnedId);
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
    return openMenu(owner, 'InventoryScreen', () => {
        const screen = new net.minecraft.client.gui.screens.inventory.InventoryScreen(player);
        Client.setCurrentScreen(screen);
        return screen;
    });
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

export function setItemSlot(slot, owner = null, sequence = null) {
    if (!(slot >= 0 && slot <= 8) || Player.getHeldItemIndex() === slot) return;
    const select = () => {
        if (Player.getPlayer() && (typeof owner !== 'function' || owner())) ensureHeldSlot(slot, sequence);
    };
    ScheduleTask(owner && typeof owner !== 'function' ? owner.guardCallback(select) : guardWorldCallback(select));
}

// Combat needs a full tick between selecting a slot and using it, without leaving queued swaps after a phase change.
export function ensureHeldSlot(slot, sequence = null) {
    if (!Number.isInteger(slot) || slot < 0 || slot > 8) return false;
    const from = Player.getHeldItemIndex();
    if (from === slot) return true;
    Player.setHeldItemIndex(slot);
    recordSelection(from, slot, sequence);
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
        require('./Rotations').Rotations.stop();
    },
    guiName: getGuiName,
};

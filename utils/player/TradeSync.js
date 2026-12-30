import { MacroState } from '../MacroState';
import { skyblockItem } from '../SkyblockItemUtil';
import { getHotbarIndex, recordHotbarEdit } from './ExpectedActions';
import { clickSlot, getGuiName, toolId } from './Inventory';

const TRANSFER_WINDOW_MS = 3000;
const pending = [];
const clean = (name) =>
    skyblockItem
        .clean(name)
        .replace(/^[^a-z0-9]+/, '')
        .replace(/\s+/g, ' ');

function stack(item) {
    return item ? { id: toolId(item), name: clean(item.getName()), count: Number(item.getStackSize()) } : null;
}

function matches(item, name) {
    const id = skyblockItem.get(name)?.id;
    return id && !item.id.startsWith('minecraft:') ? item.id === id : item.name === name;
}

function isBazaarProduct(item) {
    const id = item.id.startsWith('minecraft:') ? skyblockItem.get(item.name)?.id : item.id;
    return !!(id && skyblockItem.products[id]);
}

function hotbar() {
    const inventory = Player.getInventory();
    const items = [];
    for (let slot = 0; slot < 9; slot++) items.push(stack(inventory.getStackInSlot(slot)));
    return items;
}

// Server-side trades can update slots other than the menu button that was clicked.
const observe = register('tick', () => {
    const now = Date.now();
    const current = Player.getPlayer() && hotbar();
    for (let i = pending.length - 1; i >= 0; i--) {
        const { runs, before, receive, screen, until } = pending[i];
        if (!current || now > until || !runs.some((run) => MacroState.isCurrentRun(run))) {
            pending.splice(i, 1);
            continue;
        }
        for (let j = before.length - 1; j >= 0; j--) {
            const { slot, old, outgoing } = before[j];
            const next = current[slot];
            if (!old && !next) continue;
            if (old && next && old.id === next.id && old.count === next.count && old.name === next.name) continue;
            before.splice(j, 1);
            if (old && next && (old.id !== next.id || old.name !== next.name)) continue;
            const incoming = (next?.count ?? 0) > (old?.count ?? 0);
            if (incoming ? !receive.some((name) => matches(next, name)) : !outgoing) continue;
            recordHotbarEdit(slot, screen.equals(Client.currentGui.get()) ? screen : null, runs);
            for (const run of runs) {
                if (MacroState.isCurrentRun(run) && run.module.onHotbarTrade) run.module.onHotbarTrade(slot, old?.id ?? null, next?.id ?? null);
            }
        }
        if (!before.length) pending.splice(i, 1);
    }
    if (!pending.length) observe.unregister();
}).unregister();

export function clickTradeSlot(slot, { receive = [], spend = [], sellAll = false, sellSlot = false }) {
    const runs = MacroState.getFailsafeRuns();
    const screen = Client.currentGui.get();
    if (!runs.length || !screen || !Player.getPlayer()) return clickSlot(slot);
    const before = [];
    const remove = spend.map(clean).filter(Boolean);
    const add = receive.map(clean).filter(Boolean);
    const sold = sellSlot ? getHotbarIndex(slot) : -1;
    if (sellSlot && sold < 0) return clickSlot(slot);
    hotbar().forEach((item, index) => {
        const outgoing = item && (sold === index || (sellAll && isBazaarProduct(item)) || remove.some((name) => matches(item, name)));
        if (outgoing || (add.length && (!item || add.some((name) => matches(item, name))))) before.push({ slot: index, old: item, outgoing });
    });
    if (!clickSlot(slot)) return false;
    if (before.length) {
        pending.push({ before, receive: add, screen, runs, until: Date.now() + TRANSFER_WINDOW_MS });
        if (pending.length === 1) observe.register();
    }
    return true;
}

export function clickOrderSlot(slot, shift = false, button = 'LEFT') {
    if (!shift && button === 'LEFT' && /\bBazaar Orders\b/i.test(getGuiName())) {
        const container = Player.getContainer();
        if (container && slot >= 0 && slot < container.getSize() - 36) {
            const match = clean(container.getStackInSlot(slot)?.getName()).match(/^buy (.+)$/);
            if (match) return clickTradeSlot(slot, { receive: [match[1]] });
        }
    }
    return clickSlot(slot, shift, button);
}

register('worldUnload', () => {
    pending.length = 0;
    observe.unregister();
});

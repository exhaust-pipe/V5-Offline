import { MacroState } from '../MacroState';
import { skyblockItem } from '../SkyblockItemUtil';
import { getHotbarIndex, notifyHotbarTransfer, recordHotbarEdit } from './ExpectedActions';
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

function tradeTarget(value) {
    const name = clean(value?.name ?? value);
    if (!name) return null;
    return { name, ids: skyblockItem.getTradeIds(name, value?.id) };
}

function matches(item, target) {
    if (!target.ids || item.id.startsWith('minecraft:')) return item.name === target.name;
    return target.ids.includes(item.id);
}

function isBazaarProduct(item) {
    if (!item.id.startsWith('minecraft:')) return !!skyblockItem.products[item.id];
    return skyblockItem.getTradeIds(item.name)?.some((id) => skyblockItem.products[id]);
}

// Server-side trades can update slots other than the menu button that was clicked.
const observe = register('tick', () => {
    const now = Date.now();
    const inventory = Player.getPlayer() && Player.getInventory();
    const current = [];
    for (let i = pending.length - 1; i >= 0; i--) {
        const { runs, before, receive, screen, until } = pending[i];
        if (!inventory || now > until || !runs.some((run) => MacroState.isCurrentRun(run))) {
            pending.splice(i, 1);
            continue;
        }
        for (let j = before.length - 1; j >= 0; j--) {
            const { slot, old, outgoing } = before[j];
            if (current[slot] === undefined) current[slot] = stack(inventory.getStackInSlot(slot));
            const next = current[slot];
            if (!old && !next) continue;
            if (old && next && old.id === next.id && old.count === next.count && old.name === next.name) continue;
            before.splice(j, 1);
            if (old && next && (old.id !== next.id || old.name !== next.name)) continue;
            const incoming = (next?.count ?? 0) > (old?.count ?? 0);
            if (incoming ? !receive.some((target) => matches(next, target)) : !outgoing) continue;
            recordHotbarEdit(slot, screen.equals(Client.currentGui.get()) ? screen : null, runs);
            notifyHotbarTransfer(slot, old?.id ?? null, next?.id ?? null, runs);
        }
        if (!before.length) pending.splice(i, 1);
    }
    if (!pending.length) observe.unregister();
}).unregister();

export function clickTradeSlot(slot, options) {
    const { receive = [], spend = [], sellAll, spendSlot, spendHeld, shift = false, button = 'LEFT' } = options;
    const runs = MacroState.getFailsafeRuns();
    const screen = Client.currentGui.get();
    if (!runs.length || !screen || !Player.getPlayer()) return clickSlot(slot, shift, button);
    const before = [];
    const add = receive.map(tradeTarget).filter(Boolean);
    const inventory = Player.getInventory();
    if (options.sellSlot || spendSlot || spendHeld) {
        const index = spendHeld ? Player.getHeldItemIndex() : getHotbarIndex(slot);
        const old = index >= 0 && stack(inventory.getStackInSlot(index));
        if (old && (!spendHeld || old.count === 1)) before.push({ slot: index, old, outgoing: true });
    } else if (sellAll || spend.length || add.length) {
        const remove = spend.map(tradeTarget).filter(Boolean);
        for (let index = 0; index < 9; index++) {
            const item = stack(inventory.getStackInSlot(index));
            const outgoing = item && ((sellAll && isBazaarProduct(item)) || remove.some((target) => matches(item, target)));
            if (outgoing || (add.length && (!item || add.some((target) => matches(item, target))))) before.push({ slot: index, old: item, outgoing });
        }
    }
    if (!clickSlot(slot, shift, button)) return false;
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
            const order = container.getStackInSlot(slot);
            const match = clean(order?.getName()).match(/^buy (.+)$/);
            if (match) return clickTradeSlot(slot, { receive: [{ name: match[1], id: toolId(order) }] });
        }
    }
    return clickSlot(slot, shift, button);
}

register('worldUnload', () => {
    pending.length = 0;
    observe.unregister();
});

import { MacroState } from '../MacroState';

const OPEN_WINDOW_MS = 4000;
const SYNC_WINDOW_MS = 1000;
const BAZAAR_PROGRESS_MS = 3000;
let pending = [];
let opened = null;
let selections = [];
const edits = new Map();

export function isChestMenu(title) {
    if (!title) return false;
    if (/^(?:Large )?(?:Treasure |Trapped )?Chest$/i.test(title)) return true;
    return ['container.chest', 'container.chestDouble'].some((key) => String(net.minecraft.network.chat.Component.translatable(key).getString()) === title);
}

export function expectGui(matcher, owner) {
    const runs = MacroState.getFailsafeRuns();
    if (!runs.length) return;
    const active = typeof owner === 'function' ? owner : owner.guardCallback(() => true);
    const source = owner.failsafeRun;
    const now = Date.now();
    // Mining stats can request menus from a worker. Only the client thread owns the pending list.
    Client.getMinecraft().execute(() => {
        if (!runs.some((run) => MacroState.isCurrentRun(run))) return;
        pending = pending.filter((request) => request.until > now);
        pending.push({ matcher, active, runs, source, until: now + OPEN_WINDOW_MS });
    });
}

register('guiOpened', (screen) => {
    opened = null;
    if (!pending.length) return;
    const now = Date.now();
    const container = screen instanceof net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
    const title = container ? ChatLib.removeFormatting(String(screen.getTitle().getString())).trim() : null;
    pending = pending.filter(({ matcher, active, runs, source, until }) => {
        if (now >= until || !active()) return false;
        const matches =
            typeof matcher === 'string'
                ? String(screen.getClass().getSimpleName()) === matcher
                : container && (typeof matcher === 'function' ? matcher(title) : matcher.test(title));
        if (!matches) return true;
        // Consume duplicate attempts together so a later manual reopen gets no exemption.
        const market = title === 'Trades' ? 'trades' : container && /\bBazaar Orders\b/i.test(title) ? 'orders' : null;
        const owners = market ? MacroState.getLocalFailsafeRuns(source) : [];
        opened = { screen, runs, market, owners, monitor: null, until: 0 };
        return false;
    });
});

export function isExpectedGui(run, screen) {
    return opened && opened.screen.equals(screen) && opened.runs.includes(run);
}

// A collector can hand the same order book back to its parent without opening a new screen.
export function recordBazaarProgress(owner, market = 'orders') {
    const run = owner.failsafeRun;
    if (!opened || opened.market !== market || !opened.screen.equals(Client.currentGui.get())) return;
    if (!MacroState.getLocalFailsafeRuns(run).some((source) => opened.owners.includes(source))) return;
    opened.monitor = run;
    opened.monitorRuns = MacroState.getFailsafeRuns();
    opened.until = Date.now() + BAZAAR_PROGRESS_MS;
}

export function isBazaarActive(run, screen) {
    if (!opened || !opened.monitor || opened.until <= Date.now()) return false;
    return opened.screen.equals(screen) && opened.monitorRuns.includes(run) && MacroState.isCurrentRun(opened.monitor);
}

export function protectedHotbarSlots(extra = []) {
    const slots = new Set(extra);
    for (const { module } of MacroState.getFailsafeRuns()) {
        for (const slot of module.getProtectedHotbarSlots()) slots.add(slot);
    }
    return slots;
}

export function recordSelection(from, to) {
    const now = Date.now();
    const previous = selections[0];
    const chain = previous && previous.to === from ? selections.filter((step) => step.until > now && step.from !== from) : [];
    selections = [{ from, to, until: now + SYNC_WINDOW_MS, runs: MacroState.getFailsafeRuns() }, ...chain];
}

// Freeze the evidence at packet receipt. Later swaps alone cannot excuse an unrelated correction.
export function matchingSelection(from, to) {
    const history = selections;
    const latest = history[0];
    if (!latest || latest.to !== from) return null;
    const now = Date.now();
    const step = history.find((entry) => entry.from === to && entry.until > now);
    if (!step) return null;
    return (run, current) => {
        if (current === to || !step.runs.includes(run) || !latest.runs.includes(run)) return false;
        const next = selections[0];
        return current === from || (next && next !== latest && next.to === current && next.runs.includes(run));
    };
}

export function expectToolSync(slot, until, active) {
    edits.set(slot, { until, active, runs: MacroState.getFailsafeRuns() });
}

export function getHotbarIndex(slot) {
    const player = Player.getPlayer();
    const screen = Client.currentGui.get();
    if (!player || !(screen instanceof net.minecraft.client.gui.screens.inventory.AbstractContainerScreen)) return -1;
    const menu = screen.getMenu();
    if (!menu.isValidSlotIndex(slot)) return -1;
    const target = menu.getSlot(slot);
    if (!target || !target.container.equals(player.getInventory())) return -1;
    const index = target.getContainerSlot();
    return index >= 0 && index < 9 ? index : -1;
}

export function recordInventoryClick(slot) {
    if (!MacroState.isFailsafeMacroRunning()) return;
    const index = getHotbarIndex(slot);
    if (index >= 0) recordHotbarEdit(index, Client.currentGui.get(), MacroState.getFailsafeRuns());
}

export function recordHotbarEdit(index, screen, runs) {
    edits.set(index, { screen, runs, until: Date.now() + SYNC_WINDOW_MS });
}

register('guiClosed', (screen) => {
    if (opened && opened.screen.equals(screen)) opened = null;
    for (const edit of edits.values()) {
        if (!edit.screen || !edit.screen.equals(screen)) continue;
        edit.screen = null;
        edit.until = Date.now() + SYNC_WINDOW_MS;
    }
});

export function isToolSyncPending(run, slot) {
    const now = Date.now();
    if (selections.some((step) => step.to === slot && step.until > now && step.runs.includes(run))) return true;
    const edit = edits.get(slot);
    return edit && edit.until > now && edit.runs.includes(run) && (!edit.active || edit.active());
}

register('worldUnload', () => {
    pending = [];
    opened = null;
    selections = [];
    edits.clear();
});

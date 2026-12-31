import { MacroState } from '../MacroState';
import { getAngleDifference } from '../Math';

const OPEN_WINDOW_MS = 4000;
const SYNC_WINDOW_MS = 1000;
const MENU_PROGRESS_MS = 3000;
let pending = [];
let opened = null;
let selections = [];
let rotation = null;
const edits = new Map();

export function isChestMenu(title) {
    if (!title) return false;
    if (/^(?:Large )?(?:Treasure |Trapped )?Chest$/i.test(title)) return true;
    return ['container.chest', 'container.chestDouble'].some((key) => String(net.minecraft.network.chat.Component.translatable(key).getString()) === title);
}

// External scripts may still use the original matcher-first signature.
export function expectGui(matcher, owner) {
    return expectMenu(owner, matcher);
}

export function expectMenu(owner, matcher) {
    if (!owner || !matcher) return;
    const runs = MacroState.getFailsafeRuns();
    if (!runs.length) return;
    const active = typeof owner === 'function' ? owner : owner.guardCallback(() => true);
    const source = owner.failsafeRun;
    const request = { matcher, owner, active, runs, source, until: Date.now() + OPEN_WINDOW_MS };
    // Mining stats can request menus from a worker. Only the client thread owns the pending list.
    Client.getMinecraft().execute(() => {
        const now = Date.now();
        if (request.cancelled || request.until <= now || !runs.some((run) => MacroState.isCurrentRun(run))) return;
        pending = pending.filter((entry) => !entry.cancelled && entry.until > now);
        pending.push(request);
    });
    return () => {
        request.cancelled = true;
    };
}

export function openMenu(owner, matcher, action) {
    const cancel = expectMenu(owner, matcher);
    if (!cancel) return action();
    try {
        const result = action();
        if (result === false) cancel();
        return result;
    } catch (error) {
        cancel();
        throw error;
    }
}

register('guiOpened', (screen) => {
    opened = null;
    if (!pending.length) return;
    const now = Date.now();
    const container = screen instanceof net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
    const title = container ? ChatLib.removeFormatting(String(screen.getTitle().getString())).trim() : null;
    pending = pending.filter(({ matcher, owner, active, runs, source, until, cancelled }) => {
        if (cancelled || now >= until || !active()) return false;
        const matches =
            typeof matcher === 'string'
                ? String(screen.getClass().getSimpleName()) === matcher
                : container && (typeof matcher === 'function' ? matcher(title) : matcher.test(title));
        if (!matches) return true;
        // Consume duplicate attempts together so a later manual reopen gets no exemption.
        const market = title === 'Trades' ? 'trades' : container && /\bBazaar Orders\b/i.test(title) ? 'orders' : null;
        const owners = MacroState.getLocalFailsafeRuns(source);
        opened = { screen, runs, market, owner, active, owners, monitor: null, until: 0 };
        return false;
    });
});

export function isExpectedGui(run, screen) {
    return opened && opened.screen.equals(screen) && opened.runs.includes(run);
}

// A collector can hand the same order book back to its parent without opening a new screen.
export function recordBazaarProgress(owner, market = 'orders') {
    if (opened && opened.market === market) recordMenuProgress(owner);
}

export function recordMenuProgress(owner) {
    if (!opened || !opened.screen.equals(Client.currentGui.get())) return;
    if (opened.owners.length) {
        const run = owner.failsafeRun;
        if (!MacroState.getLocalFailsafeRuns(run).some((source) => opened.owners.includes(source))) return;
        opened.monitor = run;
    } else if (owner !== opened.owner || !opened.active()) return;
    opened.monitorRuns = MacroState.getFailsafeRuns();
    opened.until = Date.now() + MENU_PROGRESS_MS;
}

export function isMenuActive(run, screen) {
    if (!opened || opened.until <= Date.now() || !opened.screen.equals(screen) || !opened.monitorRuns.includes(run)) return false;
    return opened.monitor ? MacroState.isCurrentRun(opened.monitor) : !!opened.active();
}

export function protectedHotbarSlots(extra = []) {
    const slots = new Set(extra);
    for (const { module } of MacroState.getFailsafeRuns()) {
        for (const slot of module.getProtectedHotbarSlots()) slots.add(slot);
    }
    return slots;
}

export function recordSelection(from, to, sequence) {
    const now = Date.now();
    const previous = selections[0];
    const chain = previous && previous.to === from ? selections.filter((step) => step.until > now && step.from !== from) : [];
    selections = [{ from, to, sequence, until: now + SYNC_WINDOW_MS, runs: MacroState.getFailsafeRuns() }, ...chain];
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
        if (!step.runs.includes(run) || !latest.runs.includes(run)) return false;
        const next = selections[0];
        // A correction that stuck is still unexpected unless the same sequence explicitly selected that slot again.
        if (current === to && (!latest.sequence || next?.sequence !== latest.sequence || step.sequence !== latest.sequence)) return false;
        return current === from || (next && next !== latest && next.to === current && next.runs.includes(run));
    };
}

export function expectToolSync(slot, until, active) {
    edits.set(slot, { until, active, runs: MacroState.getFailsafeRuns() });
}

export function expectRotation(yaw, pitch) {
    rotation = { yaw, pitch, until: Date.now() + SYNC_WINDOW_MS };
}

export function consumeExpectedRotation({ yaw, pitch }) {
    const target = rotation;
    if (!target || Date.now() >= target.until) return false;
    const matches = Math.abs(getAngleDifference(target.yaw, yaw)) <= 0.01 && Math.abs(target.pitch - pitch) <= 0.01;
    if (matches) rotation = null;
    return matches;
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

export function notifyHotbarTransfer(slot, previousId, nextId, runs = MacroState.getFailsafeRuns()) {
    for (const run of runs) {
        if (MacroState.isCurrentRun(run) && run.module.onHotbarTrade) run.module.onHotbarTrade(slot, previousId, nextId);
    }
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
    rotation = null;
    edits.clear();
});

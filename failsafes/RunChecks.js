import FailsafeUtils from './FailsafeUtils';

const DEATH_WINDOW_MS = 5 * 60 * 1000;
const deaths = [];
let toolChecks = new WeakMap();
let guiChecks = new WeakMap();

register('worldUnload', () => {
    toolChecks = new WeakMap();
    guiChecks = new WeakMap();
});

export function checkTool(run, valid, reason) {
    if (!run) return false;
    if (valid || !FailsafeUtils.isEnabled('Item Change')) {
        toolChecks.delete(run);
        return false;
    }

    const tick = Player.getPlayer()?.tickCount;
    const previous = toolChecks.get(run);
    if (tick == null || tick === previous?.tick) return true;
    const count = previous && tick === previous.tick + 1 ? previous.count + 1 : 1;
    toolChecks.set(run, { tick, count });
    if (count === 3) FailsafeUtils.reportFromRun(run, 'Item Change', reason, { count });
    return true;
}

export function checkGui(run, unexpected) {
    if (!run) return unexpected;
    if (!unexpected || !FailsafeUtils.isEnabled('GUI Open')) {
        guiChecks.delete(run);
        return unexpected;
    }

    const now = Date.now();
    const screen = Client.currentGui.get();
    let check = guiChecks.get(run);
    if (!check || (screen ? !screen.equals(check.screen) : check.screen != null)) {
        check = { screen, since: now, warned: false, timedOut: false };
        guiChecks.set(run, check);
    }
    const elapsedMs = now - check.since;
    const timeoutMs = FailsafeUtils.settings.guiTimeoutMs;
    const timedOut = elapsedMs >= timeoutMs;
    if (!check.timedOut && (timedOut || (elapsedMs >= 2000 && !check.warned))) {
        check.warned = true;
        check.timedOut = timedOut;
        const name = Client.currentGui.getClassName() || 'Unexpected screen';
        const reason = `${name} has been open for ${Math.floor(elapsedMs / 1000)}s.`;
        FailsafeUtils.reportFromRun(run, 'GUI Open', reason, { screen: name, elapsedMs, timeoutMs, timedOut });
    }
    return true;
}

export function recordDeath(now) {
    if (!FailsafeUtils.isEnabled('Repeated Death')) {
        deaths.length = 0;
        return;
    }
    while (deaths.length && now - deaths[0] >= DEATH_WINDOW_MS) deaths.shift();
    deaths.push(now);
    const count = deaths.length;
    FailsafeUtils.reportTrigger({
        type: 'Repeated Death',
        reason: count === 1 ? 'First death in five minutes.' : `${count} deaths in five minutes.`,
        intensity: count === 1 ? 0 : 25 * 2 ** (count - 2),
        infoOnly: count === 1,
        details: { count, windowMs: DEATH_WINDOW_MS },
    });
}

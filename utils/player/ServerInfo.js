import { System } from '../Constants';
import { ClientboundAwardStatsPacket, ClientboundLoginPacket, ClientboundPingPacket, ServerboundClientCommandPacket } from '../Packets';

const TPS_WINDOW_SIZE = 40;
const TPS_TRIM_FRACTION = 0.25;
const TPS_EMA_ALPHA = 0.2;
const MAX_PING_HISTORY = 20;
const JITTER_CAP_MS = 10;
const BASELINE_SIZE = 8;
const NORMAL_TICK_MS = 50;
const RECOVERY_INTERVAL_MS = 150;
const MAX_SILENCE_MS = 5000;
const MAX_GAPS = 12;
const tickTimes = [];
const tickGaps = [];

let lastTpsNano = 0;
let lastTickMs = null;
let currentTps = 20;
let displayedTps = 20;
let tpsSamples = [];
let pingSamples = [];
let waitingForPing = false;
let pingStartNano = 0;
let lastPing = null;
let averagePing = 0;
let minimumPing = Infinity;

const addSample = (samples, value, maxSize) => {
    samples.push(value);
    if (samples.length > maxSize) samples.shift();
};

function median(samples) {
    if (samples.length < 3) return null;
    const sorted = samples.slice(-BASELINE_SIZE).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
}

function tickGap(start, end) {
    const baseline = median(tickTimes.slice(1).map((time, i) => time - tickTimes[i]));
    const ms = end - start;
    return { start, end, ms, baseline, normalized: baseline === null ? null : ms / Math.max(1, baseline / NORMAL_TICK_MS) };
}

function pingSample(end) {
    const start = pingStartNano / 1_000_000;
    const ms = end - start;
    const baseline = median(pingSamples);
    return { start, end, ms, baseline, excess: baseline === null ? null : Math.max(0, ms - baseline) };
}

const averageTps = () => {
    if (!tpsSamples.length) return currentTps;
    const trim = Math.min(Math.floor(tpsSamples.length * TPS_TRIM_FRACTION), Math.floor((tpsSamples.length - 1) / 2));
    const samples = trim ? [...tpsSamples].sort((a, b) => a - b).slice(trim, -trim) : tpsSamples;
    return samples.reduce((sum, value) => sum + value, 0) / samples.length;
};

const estimateJitter = () => {
    if (!pingSamples.length || !Number.isFinite(minimumPing)) return 0;
    const sorted = [...pingSamples].sort((a, b) => a - b);
    return Math.min(Math.max(0, (sorted[Math.floor(sorted.length / 2)] - Math.min(minimumPing, sorted[0])) / 2), JITTER_CAP_MS);
};

const normalizeTps = (value) => {
    const tps = Number(value);
    return Number.parseFloat((Number.isFinite(tps) ? Math.max(0, Math.min(20, tps)) : 20).toFixed(2));
};

const recordTpsPacket = () => {
    const now = System.nanoTime();
    if (lastTpsNano > 0) {
        lastTickMs = (now - lastTpsNano) / 1_000_000;
        // Queued packets can replace the entire TPS history before the correction arrives.
        if (lastTickMs >= 2 * NORMAL_TICK_MS && lastTickMs <= MAX_SILENCE_MS) {
            addSample(tickGaps, tickGap(lastTpsNano / 1_000_000, now / 1_000_000), MAX_GAPS);
        }
        const elapsed = Math.max(1, lastTickMs - estimateJitter());
        addSample(tpsSamples, Math.min(20, 1000 / elapsed), TPS_WINDOW_SIZE);
        currentTps += (averageTps() - currentTps) * TPS_EMA_ALPHA;
        displayedTps = normalizeTps(currentTps);
    }
    addSample(tickTimes, now / 1_000_000, BASELINE_SIZE + 1);
    lastTpsNano = now;
};

const requestPing = () => {
    if (!Player.getPlayer()) return;
    const now = System.nanoTime();
    if (waitingForPing && (now - pingStartNano) / 1_000_000 < MAX_SILENCE_MS) return;
    pingStartNano = now;
    waitingForPing = true;
    Client.sendPacket(new ServerboundClientCommandPacket(ServerboundClientCommandPacket.Action.REQUEST_STATS));
};

const resolvePing = () => {
    if (!waitingForPing) return;
    lastPing = pingSample(System.nanoTime() / 1_000_000);
    const elapsed = lastPing.ms;
    waitingForPing = false;
    addSample(pingSamples, elapsed, MAX_PING_HISTORY);
    minimumPing = Math.min(minimumPing, elapsed);
    averagePing = pingSamples.reduce((sum, value) => sum + value, 0) / pingSamples.length;
};

const reset = () => {
    lastTpsNano = 0;
    lastTickMs = null;
    tickTimes.length = 0;
    tickGaps.length = 0;
    lastPing = null;
    currentTps = 20;
    displayedTps = 20;
    tpsSamples = [];
    pingSamples = [];
    averagePing = 0;
    waitingForPing = false;
    minimumPing = Infinity;
};

register('worldLoad', reset);
register('packetReceived', recordTpsPacket).setFilteredClass(ClientboundPingPacket);
register('packetReceived', resolvePing).setFilteredClass(ClientboundAwardStatsPacket);
register('packetReceived', () => (waitingForPing = false)).setFilteredClass(ClientboundLoginPacket);
register('step', requestPing).setDelay(1);

export const getPing = () => Math.round(averagePing);

export function isNetworkStable() {
    const now = System.nanoTime();
    return (
        lastTpsNano > 0 && now - lastTpsNano < 300_000_000 && displayedTps >= 16 && averagePing <= 500 && (!waitingForPing || now - pingStartNano < 500_000_000)
    );
}

function gapStrength(ms, range) {
    if (!Number.isFinite(ms)) return 0;
    if (ms >= range.high) return 1;
    if (ms <= range.low) return 0;
    return (ms - range.low) / (range.high - range.low);
}

export function getCorrectionLag(now, range, windowMs) {
    let tick = tickTimes.length ? tickGap(tickTimes[tickTimes.length - 1], now) : null;
    let expired = null;
    for (let i = tickGaps.length - 1; i >= 0; i--) {
        const gap = tickGaps[i];
        if (now - gap.end > MAX_SILENCE_MS) break;
        if (now - gap.end > windowMs) {
            if (!expired && gapStrength(gap.normalized, range)) expired = gap;
            continue;
        }
        if (!tick || gap.normalized > tick.normalized) tick = gap;
    }
    const tickStrength = tick && tick.ms <= MAX_SILENCE_MS ? gapStrength(tick.normalized, range) : 0;
    const pending = waitingForPing && now >= pingStartNano / 1_000_000 ? pingSample(now) : null;
    const recent = lastPing && now - lastPing.end <= windowMs;
    const ping = pending && (!recent || pending.excess >= lastPing.excess) ? pending : lastPing;
    // A single stats request can be delayed independently of the tick stream.
    const fresh = lastPing && now - lastPing.end <= MAX_SILENCE_MS;
    const pingStrength = fresh && ping && now - ping.end <= windowMs && ping.ms <= MAX_SILENCE_MS ? 0.5 * gapStrength(ping.excess, range) : 0;
    const usePing = pingStrength > tickStrength;
    return {
        tick,
        ping,
        pending: ping !== null && ping === pending,
        expired: tickStrength || pingStrength ? null : expired,
        lastTickMs,
        avgPing: pingSamples.length ? getPing() : null,
        tps: tpsSamples.length ? getTPS() : null,
        gap: usePing ? ping : tick,
        source: usePing ? 'RTT' : 'tick',
        strength: Math.max(tickStrength, pingStrength),
    };
}

export function hasTickStreamRecoveredSince(since) {
    const [first, second, last] = tickTimes.slice(-3);
    if (last === undefined || first < since || System.nanoTime() / 1_000_000 - last >= RECOVERY_INTERVAL_MS) return false;
    // A burst of queued pings alone is not evidence of recovery.
    return last - first >= NORMAL_TICK_MS && second - first < RECOVERY_INTERVAL_MS && last - second < RECOVERY_INTERVAL_MS;
}

export function getTPS() {
    return displayedTps;
}

export function getTpsColor(tps) {
    if (tps > 19.8) return 0x00aa00;
    if (tps > 19) return 0x55ff55;
    if (tps > 17.5) return 0xffaa00;
    if (tps > 12) return 0xff5555;
    return 0xaa0000;
}

export function getPingColor(ping) {
    if (ping < 50) return 0x55ff55;
    if (ping < 100) return 0x00aa00;
    if (ping < 149) return 0xffff55;
    if (ping < 249) return 0xffaa00;
    return 0xff5555;
}

export const getServerInfo = () => ({ ping: getPing(), tps: getTPS() });

export function getLobbyId() {
    for (const line of Scoreboard.getLines() || []) {
        const match = ChatLib.removeFormatting(String(line.getName())).match(/\b(?:mini|mega)\d+[a-zA-Z]*\b/);
        if (match) return match[0];
    }
    return null;
}

// Legacy compatibility for Offline files that still use the pre-5.2 object API.
export const ServerInfo = {
    getPing,
    getTPS,
    getTpsColor,
    getPingColor,
    getServerInfo,
};

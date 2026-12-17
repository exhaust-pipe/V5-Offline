import { System } from '../Constants';
import { ClientboundAwardStatsPacket, ClientboundLoginPacket, ClientboundPingPacket, ServerboundClientCommandPacket } from '../Packets';

const TPS_WINDOW_SIZE = 40;
const TPS_TRIM_FRACTION = 0.25;
const TPS_EMA_ALPHA = 0.2;
const MAX_PING_HISTORY = 20;
const JITTER_CAP_MS = 10;
const TICK_BASELINE_SIZE = 8;
const NORMAL_TICK_MS = 50;
const RECOVERY_INTERVAL_MS = 150;
const tickTimes = [];

let lastTpsNano = 0;
let currentTps = 20;
let displayedTps = 20;
let tpsSamples = [];
let pingSamples = [];
let waitingForPing = false;
let pingStartNano = 0;
let averagePing = 0;
let minimumPing = Infinity;

const addSample = (samples, value, maxSize) => {
    samples.push(value);
    if (samples.length > maxSize) samples.shift();
};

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
    addSample(tickTimes, now / 1_000_000, TPS_WINDOW_SIZE);
    if (lastTpsNano > 0) {
        const elapsed = Math.max(1, (now - lastTpsNano) / 1_000_000 - estimateJitter());
        addSample(tpsSamples, Math.min(20, 1000 / elapsed), TPS_WINDOW_SIZE);
        currentTps += (averageTps() - currentTps) * TPS_EMA_ALPHA;
        displayedTps = normalizeTps(currentTps);
    }
    lastTpsNano = now;
};

const requestPing = () => {
    if (!Player.getPlayer() || waitingForPing) return;
    Client.sendPacket(new ServerboundClientCommandPacket(ServerboundClientCommandPacket.Action.REQUEST_STATS));
    pingStartNano = System.nanoTime();
    waitingForPing = true;
};

const resolvePing = () => {
    if (!waitingForPing) return;
    const elapsed = (System.nanoTime() - pingStartNano) / 1_000_000;
    waitingForPing = false;
    addSample(pingSamples, elapsed, MAX_PING_HISTORY);
    minimumPing = Math.min(minimumPing, elapsed);
    averagePing = pingSamples.reduce((sum, value) => sum + value, 0) / pingSamples.length;
};

const reset = () => {
    lastTpsNano = 0;
    tickTimes.length = 0;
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

export function getRecentTickGap(now, range, windowMs) {
    const { low, high } = range;
    // A correction can arrive on either side of the first ping after a stall.
    let end = now;
    for (let i = tickTimes.length - 1; i >= TICK_BASELINE_SIZE && now - end <= windowMs; i--) {
        const start = tickTimes[i];
        const baseline = (start - tickTimes[i - TICK_BASELINE_SIZE]) / TICK_BASELINE_SIZE;
        const normalizedGap = (end - start) / Math.max(1, baseline / NORMAL_TICK_MS);
        if (normalizedGap >= low) {
            const strength = normalizedGap >= high ? 1 : (normalizedGap - low) / (high - low);
            return { start, end, strength };
        }
        end = start;
    }
    return null;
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

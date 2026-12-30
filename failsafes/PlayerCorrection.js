import { System } from '../utils/Constants';
import { isFailsafeMacroRunning, subscribe } from '../utils/MacroState';
import { getAngleDifference, wrapTo180 } from '../utils/Math';
import { ClientboundPlayerRotationPacket, ServerboundMovePlayerPacket } from '../utils/Packets';
import { getCorrectionLag, hasTickStreamRecoveredSince } from '../utils/player/ServerInfo';
import { registerSkyblockEvent } from '../utils/SkyblockEvents';
import { showCorrectionDebug } from './FailsafeDebug';
import FailsafeUtils from './FailsafeUtils';

const PositionMoveRotation = net.minecraft.world.entity.PositionMoveRotation;
const Relative = net.minecraft.world.entity.Relative;
const HISTORY_MS = 2500;
const MAX_SAMPLES = 64;
const MIN_ROLLBACK_AGE_MS = 100;
const history = [];
let session = 0;

function reset() {
    history.length = 0;
    session++;
}

register('worldLoad', reset);
register('worldUnload', reset);
for (const event of ['serverchange', 'death', 'warp']) registerSkyblockEvent(event, reset);
subscribe(() => {
    if (!isFailsafeMacroRunning()) reset();
});

register('packetSent', (packet, event) => {
    if (!isFailsafeMacroRunning() || event.isCancelled() || (!packet.hasPosition() && !packet.hasRotation())) return;
    const at = System.nanoTime() / 1_000_000;
    while (history.length && (history.length >= MAX_SAMPLES || at - history[0].at > HISTORY_MS)) history.shift();
    const previous = history[history.length - 1];
    // Partial movement packets only update the fields they carry. Never fill gaps from a later camera pose.
    history.push({
        at,
        x: packet.getX(previous?.x ?? NaN),
        y: packet.getY(previous?.y ?? NaN),
        z: packet.getZ(previous?.z ?? NaN),
        yaw: packet.getYRot(previous?.yaw ?? NaN),
        pitch: packet.getXRot(previous?.pitch ?? NaN),
    });
}).setFilteredClass(ServerboundMovePlayerPacket);

function pose(value) {
    const pos = value.position();
    return { x: Number(pos.x()), y: Number(pos.y()), z: Number(pos.z()), yaw: wrapTo180(value.yRot()), pitch: Number(value.xRot()) };
}

const distanceTo = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const rotationTo = (a, b) => Math.abs(getAngleDifference(a.yaw, b.yaw)) + Math.abs(a.pitch - b.pitch);

function matchQuality(error, tolerance, limit) {
    if (!Number.isFinite(error) || error >= limit) return 0;
    return error <= tolerance ? 1 : (limit - error) / (limit - tolerance);
}

function findRollback(correction) {
    const { type, receivedAt, from, to, distance, yawDiff, pitchDiff, settings } = correction;
    const lag = getCorrectionLag(receivedAt, settings.lagGapRange, settings.rollbackWindowMs);
    const samples = history.filter((sample) => sample.at <= receivedAt && receivedAt - sample.at <= HISTORY_MS);
    const result = { lag, samples: samples.length, match: 0 };
    if (!lag.strength) {
        if (lag.expired) return { ...result, reason: 'gap outside window' };
        return { ...result, reason: lag.tick?.baseline == null ? 'no tick baseline or RTT spike' : 'no qualifying gap' };
    }
    if (samples.length < 2) return { ...result, reason: 'insufficient movement history' };

    const { gap } = lag;
    const earliest = Math.max(receivedAt - HISTORY_MS, gap.start - settings.rollbackWindowMs);
    const latest = Math.min(receivedAt - MIN_ROLLBACK_AGE_MS, gap.end);
    const last = samples[samples.length - 1];
    if (last.at < earliest) return { ...result, reason: 'movement outside window' };

    const teleport = type === 'TP';
    const rotation = yawDiff + pitchDiff;
    const delta = teleport ? distance : rotation;
    const difference = teleport ? distanceTo : rotationTo;
    const lastError = difference(last, from);
    if (!Number.isFinite(lastError)) return { ...result, reason: teleport ? 'no sent position' : 'no sent rotation' };
    const movement = matchQuality(lastError, delta / 2, delta);
    if (!movement) return { ...result, reason: 'no sent movement away from target' };

    const positionLimit = Math.min(0.18, distance / 2);
    const angleTolerance = Math.min(0.5, rotation / 4);
    const angleLimit = Math.min(3, rotation / 2);
    let best = 0;
    let bestIndex = -1;
    for (let i = samples.length - 2; i >= 0; i--) {
        const sample = samples[i];
        // While standing still the last sent pose remains valid until the next movement packet.
        if (samples[i + 1].at < earliest) break;
        if (sample.at > latest) continue;
        const posError = distanceTo(sample, to);
        const angleError = rotationTo(sample, to);
        const angle = matchQuality(angleError, angleTolerance, angleLimit);
        // A rotation-only correction leaves the player's current position untouched.
        const position = matchQuality(posError, 0.03, positionLimit);
        const quality = teleport ? position * (rotation <= 0.5 ? 1 : 0.5 + 0.5 * angle) : angle;
        const error = teleport ? posError : angleError;
        if (!Number.isFinite(error) || quality < best || (quality === best && error >= (result.error ?? Infinity))) continue;
        best = quality;
        bestIndex = i;
        result.ageMs = receivedAt - sample.at;
        result.error = error;
        result.angleError = angleError;
        if (best === 1) break;
    }
    if (!best) return { ...result, reason: result.ageMs ? 'target off sent path' : 'no eligible historical pose' };
    if (difference(last, to) <= result.error) return { ...result, reason: 'no sent movement away from target' };

    // A position-only packet can repeat a turn that finished before the gap, and vice versa.
    const departure = samples.slice(bestIndex + 1).find((sample) => difference(sample, to) >= delta / 2);
    const duringGap = departure && departure.at >= gap.start && departure.at <= gap.end;
    result.match = best * movement * (duringGap ? 1 : 0.5);
    if (!duringGap) result.reason = 'movement outside gap';
    else if (movement < 1) result.reason = 'partial movement';
    else result.reason = best === 1 ? 'matched' : 'partial match';
    return result;
}

export function readPlayerCorrection(packet) {
    const player = Player.getPlayer();
    if (!player) return null;
    const receivedAt = System.nanoTime() / 1_000_000;
    const source = PositionMoveRotation.of(player);
    const rotationOnly = packet instanceof ClientboundPlayerRotationPacket;
    const change = rotationOnly ? source.withRotation(packet.yRot(), packet.xRot()) : packet.change();
    const relatives = rotationOnly ? Relative.rotation(packet.relativeY(), packet.relativeX()) : packet.relatives();
    const from = pose(source);
    const to = pose(PositionMoveRotation.calculateAbsolute(source, change, relatives));
    const distance = distanceTo(from, to);
    const yawDiff = Math.abs(getAngleDifference(from.yaw, to.yaw));
    const pitchDiff = Math.abs(from.pitch - to.pitch);
    const type = distance >= 0.1 ? 'TP' : 'Rotation';
    if (type === 'Rotation' && (distance >= 0.001 || (yawDiff === 0 && pitchDiff === 0))) return null;

    const settings = FailsafeUtils.getFailsafeSettings(type);
    if (!settings.isEnabled) return null;
    const correction = { type, session, receivedAt, from, to, distance, yawDiff, pitchDiff, settings };
    // The client echoes the corrected pose after receipt. Only pre-correction samples can prove a rollback.
    correction.rollback = findRollback(correction);
    return correction;
}

// The loader's Rhino binds destructured parameters after ordinary parameters, regardless of their declared order.
export function reportCorrection(correction, baseIntensity, reason, details, runs) {
    if (session !== correction.session) return 0;
    const { type, receivedAt, rollback, settings } = correction;
    const recovered = hasTickStreamRecoveredSince(receivedAt);
    const rollbackConfidence = rollback.lag.strength * rollback.match * (recovered ? 1 : 0.5);
    // Rounding must not silence an uncertain correction, even for the 5-point tier.
    const intensity = rollbackConfidence >= 1 ? 0 : Math.max(1, Math.round(baseIntensity * (1 - rollbackConfidence) * 10) / 10);
    if (intensity > 0) {
        FailsafeUtils.reportTrigger({ runs, type, reason, intensity, details: { ...details, baseIntensity, rollbackConfidence } });
    }
    if (settings.debug) showCorrectionDebug(correction, recovered, rollbackConfidence, baseIntensity, intensity);
    return intensity;
}

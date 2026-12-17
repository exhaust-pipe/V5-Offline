import { chatDebug } from '../utils/Chat';
import { System } from '../utils/Constants';
import { isFailsafeMacroRunning, subscribe } from '../utils/MacroState';
import { getAngleDifference, wrapTo180 } from '../utils/Math';
import { ClientboundPlayerRotationPacket, ServerboundMovePlayerPacket } from '../utils/Packets';
import { getRecentTickGap, hasTickStreamRecoveredSince } from '../utils/player/ServerInfo';
import { registerSkyblockEvent } from '../utils/SkyblockEvents';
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

function findRollback({ type, receivedAt, from, to, distance, yawDiff, pitchDiff, settings }) {
    const gap = getRecentTickGap(receivedAt, settings.lagGapRange, settings.rollbackWindowMs);
    if (!gap || history.length < 2) return null;

    const samples = history.slice();
    const last = samples[samples.length - 1];
    if (!last || last.at < gap.start || last.at > receivedAt) return null;

    // The last sent state must also support movement away from the old pose during the stall.
    const rotation = yawDiff + pitchDiff;
    const moved = type === 'TP' ? distanceTo(last, from) < distance / 2 : rotationTo(last, from) < rotation / 2;
    if (!moved) return null;

    const earliest = Math.max(receivedAt - HISTORY_MS, gap.start - settings.rollbackWindowMs);
    const latest = Math.min(receivedAt - MIN_ROLLBACK_AGE_MS, gap.end);
    const positionLimit = type === 'TP' ? Math.min(0.18, distance / 2) : 0.1;
    const angleTolerance = Math.min(0.5, rotation / 4);
    const angleLimit = Math.min(3, rotation / 2);
    let best = 0;
    let ageMs = 0;
    for (let i = samples.length - 1; i >= 0; i--) {
        const sample = samples[i];
        if (sample.at < earliest) break;
        if (sample.at > latest) continue;
        const position = matchQuality(distanceTo(sample, to), 0.03, positionLimit);
        const angle = rotation === 0 ? 1 : matchQuality(rotationTo(sample, to), angleTolerance, angleLimit);
        // Position and rotation must agree on the same historical pose.
        const quality = Math.min(position, angle);
        if (quality <= best) continue;
        best = quality;
        ageMs = receivedAt - sample.at;
        if (best === 1) break;
    }
    return best > 0 ? { gapMs: gap.end - gap.start, ageMs, strength: gap.strength, match: best } : null;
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
export function reportCorrection(correction, baseIntensity, reason, details) {
    if (session !== correction.session) return 0;
    const { type, receivedAt, rollback } = correction;
    let rollbackConfidence = 0;
    let intensity = baseIntensity;
    if (rollback) {
        const recovered = hasTickStreamRecoveredSince(receivedAt);
        rollbackConfidence = rollback.strength * rollback.match * (recovered ? 1 : 0.5);
        // Rounding must not silence an uncertain correction, even for the 5-point tier.
        intensity = rollbackConfidence >= 1 ? 0 : Math.max(1, Math.round(baseIntensity * (1 - rollbackConfidence)));
        chatDebug(
            `${type} rollback score ${rollbackConfidence.toFixed(3)}, gap ${Math.round(rollback.gapMs)}ms (strength ${rollback.strength.toFixed(2)}), ` +
                `pose ${Math.round(rollback.ageMs)}ms earlier, match ${rollback.match.toFixed(2)}, recovered ${recovered}, intensity ${baseIntensity} -> ${intensity}.`
        );
    }
    if (intensity > 0) {
        FailsafeUtils.reportTrigger({ type, reason, intensity, details: { ...details, baseIntensity, rollbackConfidence } });
    }
    return intensity;
}

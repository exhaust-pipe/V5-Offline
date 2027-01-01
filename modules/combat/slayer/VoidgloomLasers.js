import { ArmorStandEntity } from '../../../utils/Constants';
import { wrapTo180 } from '../../../utils/Math';
import { getPing } from '../../../utils/player/ServerInfo';
import { clamp, distance2D, isLoadedEntity } from '../../../utils/Utils';

const Guardian = net.minecraft.world.entity.monster.Guardian;
const JUMP_BOOST = net.minecraft.world.effect.MobEffects.JUMP_BOOST;
const RADIATION_TICKS = 160;
const PHASE_COOLDOWN_MS = 10000;
const MAX_STRAFE_DEGREES = 15;
const GLYPH_DWELL_TICKS = 10;
const GLYPH_SAFETY_MS = 1000;
const bearing = (center, point) => (Math.atan2(point.z - center.z, point.x - center.x) * 180) / Math.PI;
const radius = (center, point) => distance2D(center.x, center.z, point.x, point.z);
const beamMargin = (distance) => (Math.atan2(0.45, Math.max(1, distance)) * 180) / Math.PI;
const inRange = (beam, distance, y) => distance <= beam.reach + 0.8 && (beam.y === null || (beam.y - y >= -0.55 && beam.y - y <= 2.25));
const eye = (entity) => ({ x: entity.getX(), y: entity.getEyeY(), z: entity.getZ() });

function impactTicks(gap, rate, margin) {
    if (Math.abs(rate) < 0.2) return Math.abs(gap) <= margin + 10 ? 0 : Infinity;
    if (Math.abs(gap) <= margin) return 0;
    if (gap * rate < 0 || Math.abs(gap) > 60) return Infinity;
    return (Math.abs(gap) - margin) / Math.abs(rate);
}

function nearestPoint(a, b, point) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / Math.max(0.001, dx * dx + dz * dz), 0, 1);
    return { x: a.x + dx * t, y: a.y + (b.y - a.y) * t, z: a.z + dz * t };
}

export class VoidgloomLasers {
    constructor(boss) {
        this.boss = boss;
        this.mountId = null;
        this.nextPhaseAt = 0;
        this.samples = new Map();
        this.beams = [];
        this.startedAt = null;
        this.rotation = 0;
        this.jumpAt = 0;
    }

    updatePhase(now) {
        const vehicle = this.boss.getVehicle();
        const mountId = vehicle instanceof ArmorStandEntity ? vehicle.getId() : null;
        const justMounted = mountId !== null && mountId !== this.mountId;
        this.mountId = mountId;

        // Skyblocker's LazerTimer follows the selected boss's mount event, even if it dismounts mid-phase.
        if (this.startedAt !== null && this.boss.tickCount >= this.endTick) {
            this.startedAt = null;
            this.rotation = 0;
            this.jumpAt = 0;
            this.samples.clear();
        }
        if (justMounted && this.startedAt === null && now >= this.nextPhaseAt) {
            this.startedAt = now;
            this.endTick = this.boss.tickCount + RADIATION_TICKS;
            this.nextPhaseAt = now + PHASE_COOLDOWN_MS;
        }
    }

    angularRate(id, angle, now, timeout = 400) {
        const previous = this.samples.get(id);
        const delta = previous ? wrapTo180(angle - previous.angle) : 0;
        const age = previous ? now - previous.at : Infinity;
        let rate = age < timeout ? previous.rate : 0;
        // Duplicate client frames between server updates must not reset the angular speed.
        if (age >= timeout || Math.abs(delta) > 0.15) {
            const measured = age > 0 && age < timeout ? (delta * 50) / age : 0;
            if (Math.abs(measured) <= 18) rate = rate ? rate * 0.6 + measured * 0.4 : measured;
            this.samples.set(id, { angle, at: now, rate });
        }
        return rate;
    }

    update(center, foreign, now) {
        this.updatePhase(now);
        if (this.startedAt === null) return false;
        const boss = this.boss;
        const player = Player.getPlayer();
        const feet = { x: Player.getX(), y: Player.getY(), z: Player.getZ() };
        this.center = center;
        this.feet = feet;
        this.observedAt = now;
        this.ticksLeft = this.endTick - boss.tickCount;
        const distance = radius(center, feet);
        const angle = bearing(center, feet);
        const playerRate = this.angularRate('player', angle, now, 125);
        const bossRate = this.angularRate('boss', boss.getYRot(), now);
        const margin = beamMargin(distance);
        this.beams.length = 0;
        let impact = Infinity;
        let spin = 0;
        const consider = (beamAngle, rate, y = null, reach = Infinity, startY = null, endY = null) => {
            const beam = { angle: beamAngle, rate, y, reach, startY, endY };
            this.beams.push(beam);
            const ticks = inRange(beam, distance, feet.y) ? impactTicks(wrapTo180(angle - beamAngle), rate - playerRate, margin) : Infinity;
            if (Math.abs(rate) >= 0.2 && (!spin || ticks < impact)) spin = Math.sign(rate);
            impact = Math.min(impact, ticks);
        };
        let live = false;
        const area = boss.getBoundingBox().inflate(26, 7, 26);
        for (const guardian of World.getWorld().getEntitiesOfClass(Guardian, area)) {
            const target = guardian.getActiveAttackTarget();
            if (!isLoadedEntity(target)) continue;
            const a = eye(guardian);
            const b = { x: target.getX(), y: target.getY() + target.getBbHeight() * 0.5, z: target.getZ() };
            const origin = nearestPoint(a, b, center);
            const offset = radius(center, origin);
            if (offset > 4 || foreign.some((other) => radius(other, nearestPoint(a, b, other)) < offset)) continue;
            live = true;
            const guardianId = guardian.getId();
            const height = nearestPoint(a, b, feet).y;
            for (const end of [a, b]) {
                const reach = radius(center, end);
                if (reach < 1.2) continue;
                const id = guardianId * 2 + (end === a ? 0 : 1);
                const beamAngle = bearing(center, end);
                const rate = this.angularRate(id, beamAngle, now);
                consider(beamAngle, rate, height, reach, origin.y, end.y);
            }
        }
        if (!live && now - this.startedAt >= 1900) {
            for (let i = 0; i < 4; i++) {
                consider(boss.getYRot() + 90 * i, bossRate);
            }
        }
        if (spin) this.rotation = spin;
        else if ((!live || !this.rotation) && Math.abs(bossRate) >= 0.2) this.rotation = Math.sign(bossRate);
        const boost = player.getEffect(JUMP_BOOST);
        this.lead = (boost ? (boost.getAmplifier() >= 2 ? 13 : 10) : 6) + Math.min(3, getPing() / 100);
        return impact <= this.lead && player.onGround() && now >= this.jumpAt;
    }

    beamAt(point, tick) {
        if (tick >= this.ticksLeft) return false;
        const distance = radius(this.center, point);
        const angle = bearing(this.center, point);
        const margin = beamMargin(distance);
        for (const beam of this.beams) {
            if (distance > beam.reach + 0.8) continue;
            if (beam.startY !== null) {
                const y = beam.startY + (beam.endY - beam.startY) * Math.min(1, distance / beam.reach);
                if (y - point.y < -0.55 || y - point.y > 2.25) continue;
            }
            const gap = wrapTo180(angle - beam.angle - beam.rate * tick);
            if (Math.abs(gap) <= margin + Math.abs(beam.rate) * 0.75) return true;
        }
        return false;
    }

    canWarpTo(landing, clickAt) {
        const now = Date.now();
        if (
            this.startedAt === null ||
            now - this.observedAt > 150 ||
            !this.beams.length ||
            this.beams.some((beam) => beam.y === null || Math.abs(beam.rate) < 0.2)
        )
            return false;
        const click = Math.max(0, Math.ceil((clickAt - now) / 50));
        const arrival = click + Math.ceil(getPing() / 50) + 2;
        for (let tick = 0; tick <= Math.min(this.ticksLeft, arrival + GLYPH_DWELL_TICKS); tick++) {
            if (tick <= arrival && this.beamAt(this.feet, tick)) return false;
            if (tick >= click && this.beamAt(landing, tick)) return false;
        }
        return true;
    }

    shouldDodgeForGlyph(glyph, now, jump, approach) {
        if (!this.beams.length || glyph.committed) return false;
        const goal = { x: glyph.x + 0.5, y: glyph.y + 1, z: glyph.z + 0.5 };
        const from = this.feet;
        const rise = Math.abs(goal.y - from.y);
        if (radius(from, goal) < 1.2 && rise <= 1) return false;
        const via = approach && approach.glyph === glyph && (approach.step || approach.bypass);
        const first = via ? radius(from, via) : 0;
        const length = first + radius(via || from, goal);
        const speed = clamp(Player.getPlayer().getSpeed() * 2, 0.15, 0.5);
        const travel = Math.ceil(length / speed);
        const reserve = GLYPH_SAFETY_MS + getPing() + 150 * rise + (approach?.isBlocked(now) ? 450 : 0);
        if (glyph.deadline - now <= travel * 50 + reserve) {
            glyph.committed = true;
            return false;
        }
        if (jump) return true;
        if (!Player.getPlayer().onGround()) return false;
        // Re-evaluate the next stretch each tick. A detour need not cross the direct line to the glyph.
        const horizon = Math.min(this.ticksLeft, travel <= 20 ? travel + GLYPH_DWELL_TICKS : 20);
        for (let tick = 1; tick <= horizon; tick++) {
            const d = Math.min(length, tick * speed);
            const beforeTurn = d < first;
            const a = beforeTurn || !via ? from : via;
            const b = beforeTurn ? via : goal;
            const t = beforeTurn ? d / first : (d - first) / Math.max(0.01, length - first);
            const y = tick >= travel ? goal.y : from.y;
            if (this.beamAt({ x: a.x + (b.x - a.x) * t, y, z: a.z + (b.z - a.z) * t }, tick)) return true;
        }
        return false;
    }

    canLand(center, takeoff, landing, ticks, drift = null) {
        const angle = bearing(center, landing);
        const distance = radius(center, landing);
        const startDistance = radius(center, takeoff);
        if (startDistance && Math.abs(wrapTo180(angle - bearing(center, takeoff))) > MAX_STRAFE_DEGREES) return false;
        const margin = beamMargin(distance);
        if (drift) {
            const previousDistance = radius(center, drift);
            // Braking inward momentum helps even before we can recover the takeoff distance.
            if (distance <= previousDistance) return false;
            const turn = Math.abs(wrapTo180(angle - bearing(center, drift)));
            // No beam prediction is needed if the retreat only narrows the angles that can hit us.
            if (!previousDistance || turn + margin <= beamMargin(previousDistance) + 1e-6) return true;
        } else if (distance < startDistance) return false;
        let tracked = false;
        for (const beam of this.beams) {
            if (!inRange(beam, distance, landing.y)) continue;
            if (Math.abs(beam.rate) < 0.2) return false;
            const gap = wrapTo180(angle - beam.angle - beam.rate * ticks);
            // Clear the passing beam before descending and leave time to jump over the next one.
            const reserve = gap * beam.rate > 0 ? this.lead : 2;
            if (Math.abs(gap) <= margin + Math.abs(beam.rate) * reserve) return false;
            tracked = true;
        }
        return tracked;
    }

    recordJump(now) {
        this.jumpAt = now + 500;
    }
}

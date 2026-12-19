import { ArmorStandEntity } from '../../../utils/Constants';
import { wrapTo180 } from '../../../utils/Math';
import { getPing } from '../../../utils/player/ServerInfo';
import { clamp, distance2D } from '../../../utils/Utils';

const Guardian = net.minecraft.world.entity.monster.Guardian;
const JUMP_BOOST = net.minecraft.world.effect.MobEffects.JUMP_BOOST;
const SIGNAL_GRACE_MS = 250;
const BEAM_RECHARGE_MS = 2000;
const bearing = (center, point) => (Math.atan2(point.z - center.z, point.x - center.x) * 180) / Math.PI;
const radius = (center, point) => distance2D(center.x, center.z, point.x, point.z);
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
    constructor() {
        this.samples = new Map();
        this.startedAt = null;
        this.lastSeenAt = 0;
        this.guardianId = null;
        this.rotation = 0;
        this.jumpAt = 0;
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

    update(boss, center, foreign, now) {
        const mounted = boss.getVehicle() instanceof ArmorStandEntity;
        const area = boss.getBoundingBox().inflate(26, 7, 26);
        const guardians = World.getWorld().getEntitiesOfClass(Guardian, area);
        if (!mounted && this.startedAt === null && guardians.isEmpty()) return false;
        const player = Player.getPlayer();
        const feet = { x: Player.getX(), y: Player.getY(), z: Player.getZ() };
        const distance = radius(center, feet);
        const angle = bearing(center, feet);
        const playerRate = this.angularRate('player', angle, now, 125);
        const bossRate = this.angularRate('boss', boss.getYRot(), now);
        const margin = (Math.atan2(0.45, Math.max(1, distance)) * 180) / Math.PI;
        let impact = Infinity;
        let spin = 0;
        const consider = (beamAngle, rate, inRange) => {
            const ticks = inRange ? impactTicks(wrapTo180(angle - beamAngle), rate - playerRate, margin) : Infinity;
            if (Math.abs(rate) >= 0.2 && (!spin || ticks < impact)) spin = Math.sign(rate);
            impact = Math.min(impact, ticks);
        };
        let live = false;
        let recharging = false;
        for (const guardian of guardians) {
            const guardianId = guardian.getId();
            const target = guardian.getActiveAttackTarget();
            if (!target) {
                if (guardianId === this.guardianId) recharging = true;
                continue;
            }
            const a = eye(guardian);
            const b = { x: target.getX(), y: target.getY() + target.getBbHeight() * 0.5, z: target.getZ() };
            const offset = radius(center, nearestPoint(a, b, center));
            if (offset > 4 || foreign.some((other) => radius(other, nearestPoint(a, b, other)) < offset)) continue;
            live = true;
            this.guardianId = guardianId;
            const height = nearestPoint(a, b, feet).y - feet.y;
            for (const end of [a, b]) {
                const reach = radius(center, end);
                if (reach < 1.2) continue;
                const id = guardianId * 2 + (end === a ? 0 : 1);
                const beamAngle = bearing(center, end);
                const rate = this.angularRate(id, beamAngle, now);
                consider(beamAngle, rate, height >= -0.55 && height <= 2.25 && reach + 0.8 >= distance);
            }
        }
        // The mount can disappear during a hitshield while the same beams are still active.
        if (!mounted && !live) {
            if (now - this.lastSeenAt >= (recharging ? BEAM_RECHARGE_MS : SIGNAL_GRACE_MS)) {
                this.startedAt = null;
                this.guardianId = null;
                this.rotation = 0;
                this.jumpAt = 0;
                this.samples.clear();
            }
            return false;
        }
        this.startedAt ??= now;
        this.lastSeenAt = now;
        if (!live && now - this.startedAt >= 1900) {
            for (let i = 0; i < 4; i++) {
                consider(boss.getYRot() + 90 * i, bossRate, true);
            }
        }
        if (spin) this.rotation = spin;
        else if ((!live || !this.rotation) && Math.abs(bossRate) >= 0.2) this.rotation = Math.sign(bossRate);
        const boost = player.getEffect(JUMP_BOOST);
        const lead = (boost ? (boost.getAmplifier() >= 2 ? 13 : 10) : 6) + Math.min(3, getPing() / 100);
        return impact <= lead && player.onGround() && now >= this.jumpAt;
    }

    jump(now) {
        Client.setKey('space', true);
        this.jumpAt = now + 500;
    }
}

import { ArmorStandEntity } from '../../../utils/Constants';
import { wrapTo180 } from '../../../utils/Math';
import { getPing } from '../../../utils/player/ServerInfo';
import { clamp, distance2D } from '../../../utils/Utils';

const Guardian = net.minecraft.world.entity.monster.Guardian;
const JUMP_BOOST = net.minecraft.world.effect.MobEffects.JUMP_BOOST;
const bearing = (center, point) => (Math.atan2(point.z - center.z, point.x - center.x) * 180) / Math.PI;
const radius = (center, point) => distance2D(center.x, center.z, point.x, point.z);
const eye = (entity) => ({ x: entity.getX(), y: entity.getEyeY(), z: entity.getZ() });

function nearestPoint(a, b, point) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / Math.max(0.001, dx * dx + dz * dz), 0, 1);
    return { x: a.x + dx * t, y: a.y + (b.y - a.y) * t, z: a.z + dz * t };
}

export class VoidgloomLasers {
    constructor() {
        this.samples = new Map();
        this.mountedAt = null;
        this.jumpAt = 0;
    }

    impact(id, angle, playerAngle, margin, now) {
        const previous = this.samples.get(id);
        const delta = previous ? wrapTo180(angle - previous.angle) : 0;
        const age = previous ? now - previous.at : Infinity;
        let rate = age < 400 ? previous.rate : 0;
        // Duplicate client frames between server updates must not reset the angular speed.
        if (age >= 400 || Math.abs(delta) > 0.15) {
            const measured = age > 0 && age < 400 ? (delta * 50) / age : 0;
            if (Math.abs(measured) <= 18) rate = rate ? rate * 0.6 + measured * 0.4 : measured;
            this.samples.set(id, { angle, at: now, rate });
        }
        const gap = wrapTo180(playerAngle - angle);
        if (Math.abs(rate) < 0.2) return Math.abs(gap) <= margin + 10 ? 0 : Infinity;
        if (gap * rate < 0 || Math.abs(gap) > 60) return Infinity;
        return Math.max(0, Math.abs(gap) - margin) / Math.abs(rate);
    }

    update(boss, center, foreign, now) {
        if (!(boss.getVehicle() instanceof ArmorStandEntity)) {
            this.mountedAt = null;
            this.samples.clear();
            return false;
        }
        this.mountedAt ??= now;
        const player = Player.getPlayer();
        const feet = { x: Player.getX(), y: Player.getY(), z: Player.getZ() };
        const distance = radius(center, feet);
        const angle = bearing(center, feet);
        const margin = (Math.atan2(0.45, Math.max(1, distance)) * 180) / Math.PI;
        let impact = Infinity;
        let live = false;
        const area = boss.getBoundingBox().inflate(26, 7, 26);
        for (const guardian of World.getWorld().getEntitiesOfClass(Guardian, area)) {
            if (!guardian.hasActiveAttackTarget()) continue;
            const target = guardian.getActiveAttackTarget();
            if (!target) continue;
            const a = eye(guardian);
            const b = eye(target);
            const offset = radius(center, nearestPoint(a, b, center));
            if (offset > 4 || foreign.some((other) => radius(other, nearestPoint(a, b, other)) < offset)) continue;
            live = true;
            const height = nearestPoint(a, b, feet).y - feet.y;
            if (height < -0.55 || height > 2.25) continue;
            for (const end of [a, b]) {
                const reach = radius(center, end);
                if (reach < 1.2 || reach + 0.8 < distance) continue;
                const id = guardian.getId() * 2 + (end === a ? 0 : 1);
                impact = Math.min(impact, this.impact(id, bearing(center, end), angle, margin, now));
            }
        }
        if (!live && now - this.mountedAt >= 1900) {
            for (let i = 0; i < 4; i++) {
                impact = Math.min(impact, this.impact(-i - 1, boss.getYRot() + 90 * i, angle, margin, now));
            }
        }
        const boost = player.getEffect(JUMP_BOOST);
        const lead = (boost ? (boost.getAmplifier() >= 2 ? 13 : 10) : 6) + Math.min(3, getPing() / 100);
        if (impact > lead || !player.onGround() || now < this.jumpAt) return false;
        this.jumpAt = now + 500;
        return true;
    }
}

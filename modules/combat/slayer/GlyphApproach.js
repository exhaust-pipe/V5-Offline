import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';
import { BLOCKED, JUMP, jumpArc, MAX_DROP, scanGround, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { CombatBot } from '../CombatBot';
import { stopMovement, walkToCenter } from './EndMovement';

const SIDES = [
    { x: 1, z: 0 },
    { x: -1, z: 0 },
    { x: 0, z: 1 },
    { x: 0, z: -1 },
];

function glyphStride(player, dx, dz, length, drop, jump) {
    const step = stride(player, dx, dz, length, 1.1, jump);
    if (step !== BLOCKED || drop <= 1) return step;
    return scanGround({ x: dx, z: dz }, length, (point) => CombatBot.isRoamPositionSafe(point), drop) ? WALK : BLOCKED;
}

export class GlyphApproach {
    constructor(glyph) {
        this.glyph = glyph;
        this.side = 1;
        this.bypass = null;
        this.lastJump = null;
        this.blocked = false;
        this.step = null;
    }

    move(now, rotation) {
        const player = Player.getPlayer();
        const x = Player.getX();
        const z = Player.getZ();
        const targetX = this.glyph.x + 0.5;
        const targetZ = this.glyph.z + 0.5;
        const gap = Math.hypot(targetX - x, targetZ - z);
        if (!player.onGround()) return walkToCenter(this.step?.x ?? targetX, this.step?.z ?? targetZ, false, rotation);
        this.step = null;
        const rise = this.glyph.y + 1 - player.getY();
        if (gap < 0.45 && rise <= player.maxUpStep()) return walkToCenter(targetX, targetZ, false, rotation);

        const dx = gap ? (targetX - x) / gap : 1;
        const dz = gap ? (targetZ - z) / gap : 0;
        // The floor beside a placed beacon can be one block below its top.
        const drop = Math.min(MAX_DROP, Math.max(1, Player.getY() - this.glyph.y));
        const last = this.lastJump;
        const retry = last && now - last.at < 900 && Math.hypot(x - last.x, z - last.z) < 0.9 && Player.getY() < last.y + 0.5;
        const direct = gap < 0.45 ? BLOCKED : glyphStride(player, dx, dz, Math.min(gap, 1.6), drop, true);
        if (direct === JUMP && retry && now - last.at < 200) return walkToCenter(targetX, targetZ, false, rotation);
        this.blocked = direct === BLOCKED || (direct === JUMP && retry);
        if (!this.blocked) return this.advance(targetX, targetZ, direct, now, rotation);
        if (rise > 1 && gap < 3) {
            const peak = jumpArc(player, player.getY()).peak;
            const step = this.findStep(player, targetX, targetZ, rise, peak);
            if (step) {
                if (step.action === WALK || (step.action === JUMP && !retry)) return this.advance(step.x, step.z, step.action, now, rotation);
                const sx = step.x - x;
                const sz = step.z - z;
                const alongX = step.x !== targetX;
                const length = Math.abs(alongX ? sx : sz);
                // Line up with the step first if the corner of the beacon blocks a diagonal jump.
                if (length > 0.2 && glyphStride(player, alongX ? Math.sign(sx) : 0, alongX ? 0 : Math.sign(sz), length, drop, false) === WALK) {
                    return walkToCenter(alongX ? step.x : x, alongX ? z : step.z, false, rotation);
                }
                this.side = Math.sign(dx * sz - dz * sx) || this.side;
            } else if (rise > peak && gap >= 0.45 && !World.getWorld().noBlockCollision(player, player.getBoundingBox().move(targetX - x, 0, targetZ - z))) {
                // Circling an isolated pillar cannot gain height. Get close enough to touch the beacon's side.
                if (gap > 1.2 && glyphStride(player, dx, dz, gap - 1.1, drop, false) === WALK) return walkToCenter(targetX, targetZ, false, rotation);
                if (gap <= 1.2) {
                    if (!last && rise - 1 <= peak && World.getWorld().noBlockCollision(player, player.getBoundingBox().expandTowards(0, peak, 0))) {
                        return this.advance(targetX, targetZ, JUMP, now, rotation);
                    }
                    return stopMovement();
                }
            }
        }

        // Keep the chosen direction briefly so an obstructed diagonal cannot oscillate left and right.
        const bypass = this.bypass;
        if (!bypass || now >= bypass.until || glyphStride(player, bypass.x, bypass.z, 0.65, drop, false) === BLOCKED) {
            this.bypass = this.findBypass(player, dx, dz, drop, now);
        }
        if (!this.bypass) return stopMovement();
        Rotations.lookAtVector([targetX, Player.getY() + 1.3, targetZ], rotation);
        Client.setKey('shift', false);
        Client.setKey('sprint', false);
        Movement.setKeysForStraightLineCoords(x + this.bypass.x, Player.getY(), z + this.bypass.z, false, false);
    }

    advance(x, z, action, now, rotation) {
        this.bypass = null;
        if (action === JUMP) {
            this.step = { x, z };
            this.lastJump = { x: Player.getX(), y: Player.getY(), z: Player.getZ(), at: now };
        }
        return walkToCenter(x, z, action === JUMP, rotation);
    }

    findStep(player, targetX, targetZ, rise, peak) {
        const world = World.getWorld();
        const floor = player.getY();
        const body = player.getBoundingBox().setMaxY(floor + 1.8);
        let best = null;
        // Approach from a lower neighbour instead of repeatedly strafing past the same face.
        for (const dir of SIDES) {
            const x = targetX + dir.x;
            const z = targetZ + dir.z;
            const dx = x - player.getX();
            const dz = z - player.getZ();
            const gap = Math.hypot(dx, dz);
            if (gap < 0.2) continue;
            for (let up = 0.5; up < rise && up <= peak; up += 0.5) {
                const feet = body.move(dx, up, dz);
                if (!world.noBlockCollision(player, feet)) continue;
                if (world.noBlockCollision(player, feet.move(0, -0.5, 0)) || !CombatBot.isRoamPositionSafe({ x, y: floor + up, z })) break;
                const action = glyphStride(player, dx / gap, dz / gap, gap, 1, true);
                const cost = gap + (action === BLOCKED ? 5 : 0);
                if (!best || cost < best.cost) best = { x, z, cost, action };
                break;
            }
        }
        return best;
    }

    findBypass(player, dx, dz, drop, now) {
        for (const turn of [Math.PI / 4, Math.PI / 2]) {
            for (const side of [this.side, -this.side]) {
                const x = dx * Math.cos(turn) - side * dz * Math.sin(turn);
                const z = dz * Math.cos(turn) + side * dx * Math.sin(turn);
                if (glyphStride(player, x, z, 1.25, drop, false) === BLOCKED) continue;
                this.side = side;
                return { x, z, until: now + 200 };
            }
        }
        // A diagonal can clip the edge of a wall even when there is space to slide alongside it.
        for (const dir of SIDES) {
            if (dir.x * dx + dir.z * dz < -0.5 || glyphStride(player, dir.x, dir.z, 0.65, drop, false) === BLOCKED) continue;
            return { x: dir.x, z: dir.z, until: now + 100 };
        }
        return null;
    }
}

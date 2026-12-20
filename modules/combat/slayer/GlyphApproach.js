import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';
import { BLOCKED, JUMP, jumpArc, MAX_DROP, scanGround, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { CombatBot } from '../CombatBot';
import { stopMovement, walkToCenter } from './EndMovement';

const STALL_MS = 450;
const SIDES = [
    { x: 1, z: 0 },
    { x: -1, z: 0 },
    { x: 0, z: 1 },
    { x: 0, z: -1 },
];
const STEPS = [];
for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
        if (x || z) STEPS.push({ x, z, distance: Math.hypot(x, z) });
    }
}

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
        this.progress = null;
        this.climb = null;
    }

    isBlocked(now) {
        // Let move() check the new floor on landing before escalating a jump to Etherwarp.
        return !this.step && (this.blocked || (this.progress && now - this.progress.at >= STALL_MS));
    }

    move(now, rotation) {
        const player = Player.getPlayer();
        const x = Player.getX();
        const z = Player.getZ();
        const targetX = this.glyph.x + 0.5;
        const targetZ = this.glyph.z + 0.5;
        const gap = Math.hypot(targetX - x, targetZ - z);
        if (!player.onGround()) {
            if (this.step) this.step.airborne = true;
            return walkToCenter(this.step?.x ?? targetX, this.step?.z ?? targetZ, false, rotation);
        }
        // A slot swap or a cancelled warp can release jump before the game consumes it.
        if (this.step && !this.step.airborne && now - this.lastJump.at < 200) return walkToCenter(this.step.x, this.step.z, true, rotation);
        this.step = null;
        const floor = player.getY();
        const rise = this.glyph.y + 1 - floor;
        if (!this.progress || floor > this.progress.floor + 0.25 || gap < this.progress.gap - 0.3) this.progress = { floor, gap, at: now };
        if (this.climb && (now >= this.climb.until || floor > this.climb.floor + 0.25)) this.climb = null;
        if (gap < 0.45 && rise <= player.maxUpStep()) return walkToCenter(targetX, targetZ, false, rotation);

        const dx = gap ? (targetX - x) / gap : 1;
        const dz = gap ? (targetZ - z) / gap : 0;
        // The floor beside a placed beacon can be one block below its top.
        const drop = Math.min(MAX_DROP, Math.max(1, Player.getY() - this.glyph.y));
        const last = this.lastJump;
        const retry = !!last && now - last.at < 900 && Math.hypot(x - last.x, z - last.z) < 0.9 && floor < last.y + 0.5;
        const direct = gap < 0.45 ? BLOCKED : glyphStride(player, dx, dz, Math.min(gap, 1.6), drop, true);
        this.blocked = direct === BLOCKED || (direct === JUMP && retry);
        const stalled = now - this.progress.at >= STALL_MS;
        const climbing = rise > 1 && gap < 3.5;
        if (!this.blocked && !(climbing && (this.climb || (direct === WALK && stalled)))) return this.advance(targetX, targetZ, direct, now, rotation);
        const peak = jumpArc(player, floor).peak;
        if (climbing) {
            const step = this.findStep(player, targetX, targetZ, rise, peak, now);
            if (step) {
                if (step.action !== BLOCKED) return this.advance(step.x, step.z, step.action, now, rotation);
                const sx = step.x - x;
                const sz = step.z - z;
                const alongX = Math.abs(step.x - targetX) > Math.abs(step.z - targetZ);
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
                    if (!retry && rise - 1 <= peak && World.getWorld().noBlockCollision(player, player.getBoundingBox().expandTowards(0, peak, 0))) {
                        return this.advance(targetX, targetZ, JUMP, now, rotation);
                    }
                    return stopMovement();
                }
                if (stalled && rise - 1 > peak) return stopMovement();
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

    findStep(player, targetX, targetZ, rise, peak, now) {
        const world = World.getWorld();
        const floor = player.getY();
        const body = player.getBoundingBox().setMaxY(floor + 1.8);
        let best = null;
        // A broad pedestal can put the first usable stair outside the four cells touching the beacon.
        for (const dir of STEPS) {
            const x = targetX + dir.x;
            const z = targetZ + dir.z;
            if (this.climb && (this.climb.x !== x || this.climb.z !== z)) continue;
            const dx = x - player.getX();
            const dz = z - player.getZ();
            const gap = Math.hypot(dx, dz);
            if (gap < 0.2) continue;
            for (let up = 0.5; up < rise && up <= peak; up += 0.5) {
                const feet = body.move(dx, up, dz);
                if (!world.noBlockCollision(player, feet)) continue;
                if (world.noBlockCollision(player, feet.move(0, -0.5, 0)) || !CombatBot.isRoamPositionSafe({ x, y: floor + up, z })) break;
                const action = glyphStride(player, dx / gap, dz / gap, gap, 1, true);
                const cost = gap + dir.distance + (action === BLOCKED ? 5 : 0);
                if (!best || cost < best.cost) best = { x, z, cost, action };
                break;
            }
        }
        if (!best) this.climb = null;
        else if (!this.climb) this.climb = { x: best.x, z: best.z, floor, until: now + 800 };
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

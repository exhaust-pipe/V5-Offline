import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';
import { stopMovement, walkToCenter } from './EndMovement';

const BLOCKED = -1;
const WALK = 0;
const JUMP = 1;

// Check the player's width along the next stride. A clear eye-level ray can still hide a step or a hole.
function stride(player, dx, dz, length, drop, canJump) {
    const world = World.getWorld();
    const body = player.getBoundingBox();
    const clear = (box) => world.noBlockCollision(player, box);
    const step = player.maxUpStep();
    const samples = Math.ceil(length / 0.4);
    for (let i = 1; i <= samples; i++) {
        const offset = (length * i) / samples;
        const ahead = body.move(dx * offset, 0, dz * offset);
        if (clear(ahead)) {
            if (clear(ahead.expandTowards(0, -drop, 0))) return BLOCKED;
            continue;
        }
        if (clear(ahead.move(0, step, 0))) continue;
        if (!canJump) return BLOCKED;
        const rise = clear(ahead.move(0, 1.01, 0)) ? 1.01 : 2.01;
        if (rise > 2 && (player.getJumpBoostPower() < 0.2 || !clear(ahead.move(0, rise, 0)))) return BLOCKED;
        if (!clear(body.expandTowards(0, rise, 0))) return BLOCKED;
        // Re-evaluate the next stair from the new floor after landing.
        return offset <= 1.2 ? JUMP : WALK;
    }
    return WALK;
}

export class GlyphApproach {
    constructor(glyph) {
        this.glyph = glyph;
        this.side = 1;
        this.bypass = null;
        this.lastJump = null;
    }

    move(now) {
        const player = Player.getPlayer();
        const x = Player.getX();
        const z = Player.getZ();
        const targetX = this.glyph.x + 0.5;
        const targetZ = this.glyph.z + 0.5;
        const gap = Math.hypot(targetX - x, targetZ - z);
        if (!player.onGround() || gap < 0.45) return walkToCenter(targetX, targetZ, false);

        const dx = (targetX - x) / gap;
        const dz = (targetZ - z) / gap;
        const drop = Math.min(3.1, Math.max(1.1, Player.getY() - this.glyph.y - 0.9));
        const last = this.lastJump;
        const retry = last && now - last.at < 900 && Math.hypot(x - last.x, z - last.z) < 0.9 && Player.getY() < last.y + 0.5;
        const direct = stride(player, dx, dz, Math.min(gap, 1.6), drop, true);
        if (direct === JUMP && retry && now - last.at < 200) return walkToCenter(targetX, targetZ, false);
        if (direct === WALK || (direct === JUMP && !retry)) {
            this.bypass = null;
            if (direct === JUMP) this.lastJump = { x, y: Player.getY(), z, at: now };
            return walkToCenter(targetX, targetZ, direct === JUMP);
        }

        // Keep the chosen direction briefly so an obstructed diagonal cannot oscillate left and right.
        const bypass = this.bypass;
        if (!bypass || now >= bypass.until || stride(player, bypass.x, bypass.z, 0.65, drop, false) === BLOCKED) {
            this.bypass = this.findBypass(player, dx, dz, drop, now);
        }
        if (!this.bypass) return stopMovement();
        Rotations.lookAtVector([targetX, Player.getY() + 1.3, targetZ]);
        Client.setKey('shift', false);
        Client.setKey('sprint', false);
        Movement.setKeysForStraightLineCoords(x + this.bypass.x, Player.getY(), z + this.bypass.z, false, false);
    }

    findBypass(player, dx, dz, drop, now) {
        for (const turn of [Math.PI / 4, Math.PI / 2]) {
            for (const side of [this.side, -this.side]) {
                const x = dx * Math.cos(turn) - side * dz * Math.sin(turn);
                const z = dz * Math.cos(turn) + side * dx * Math.sin(turn);
                if (stride(player, x, z, 1.25, drop, false) === BLOCKED) continue;
                this.side = side;
                return { x, z, until: now + 200 };
            }
        }
        // A diagonal can clip the edge of a wall even when there is space to slide alongside it.
        for (const [x, z] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ]) {
            if (x * dx + z * dz < -0.5 || stride(player, x, z, 0.65, drop, false) === BLOCKED) continue;
            return { x, z, until: now + 100 };
        }
        return null;
    }
}

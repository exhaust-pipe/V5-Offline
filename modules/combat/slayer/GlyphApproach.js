import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';
import { BLOCKED, JUMP, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { stopMovement, walkToCenter } from './EndMovement';

export class GlyphApproach {
    constructor(glyph) {
        this.glyph = glyph;
        this.side = 1;
        this.bypass = null;
        this.lastJump = null;
    }

    move(now, rotation) {
        const player = Player.getPlayer();
        const x = Player.getX();
        const z = Player.getZ();
        const targetX = this.glyph.x + 0.5;
        const targetZ = this.glyph.z + 0.5;
        const gap = Math.hypot(targetX - x, targetZ - z);
        if (!player.onGround() || gap < 0.45) return walkToCenter(targetX, targetZ, false, rotation);

        const dx = (targetX - x) / gap;
        const dz = (targetZ - z) / gap;
        const drop = Math.min(3.1, Math.max(1.1, Player.getY() - this.glyph.y - 0.9));
        const last = this.lastJump;
        const retry = last && now - last.at < 900 && Math.hypot(x - last.x, z - last.z) < 0.9 && Player.getY() < last.y + 0.5;
        const direct = stride(player, dx, dz, Math.min(gap, 1.6), drop, true);
        if (direct === JUMP && retry && now - last.at < 200) return walkToCenter(targetX, targetZ, false, rotation);
        if (direct === WALK || (direct === JUMP && !retry)) {
            this.bypass = null;
            if (direct === JUMP) this.lastJump = { x, y: Player.getY(), z, at: now };
            return walkToCenter(targetX, targetZ, direct === JUMP, rotation);
        }

        // Keep the chosen direction briefly so an obstructed diagonal cannot oscillate left and right.
        const bypass = this.bypass;
        if (!bypass || now >= bypass.until || stride(player, bypass.x, bypass.z, 0.65, drop, false) === BLOCKED) {
            this.bypass = this.findBypass(player, dx, dz, drop, now);
        }
        if (!this.bypass) return stopMovement();
        Rotations.lookAtVector([targetX, Player.getY() + 1.3, targetZ], rotation);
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

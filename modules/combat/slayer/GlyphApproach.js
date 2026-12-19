import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';
import { BLOCKED, JUMP, MAX_DROP, scanGround, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { CombatBot } from '../CombatBot';
import { stopMovement, walkToCenter } from './EndMovement';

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
        // The floor beside a placed beacon can be one block below its top.
        const drop = Math.min(MAX_DROP, Math.max(1, Player.getY() - this.glyph.y));
        const last = this.lastJump;
        const retry = last && now - last.at < 900 && Math.hypot(x - last.x, z - last.z) < 0.9 && Player.getY() < last.y + 0.5;
        const direct = glyphStride(player, dx, dz, Math.min(gap, 1.6), drop, true);
        if (direct === JUMP && retry && now - last.at < 200) return walkToCenter(targetX, targetZ, false, rotation);
        if (direct === WALK || (direct === JUMP && !retry)) {
            this.bypass = null;
            if (direct === JUMP) this.lastJump = { x, y: Player.getY(), z, at: now };
            return walkToCenter(targetX, targetZ, direct === JUMP, rotation);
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
        for (const dir of [
            { x: 1, z: 0 },
            { x: -1, z: 0 },
            { x: 0, z: 1 },
            { x: 0, z: -1 },
        ]) {
            if (dir.x * dx + dir.z * dz < -0.5 || glyphStride(player, dir.x, dir.z, 0.65, drop, false) === BLOCKED) continue;
            return { x: dir.x, z: dir.z, until: now + 100 };
        }
        return null;
    }
}

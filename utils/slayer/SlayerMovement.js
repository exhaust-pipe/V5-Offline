import { Movement } from '../player/Movement';

export const BLOCKED = -1;
export const WALK = 0;
export const JUMP = 1;

// Check the player's width along the next stride. A clear eye-level ray can still hide a step or a hole.
export function stride(player, dx, dz, length, drop, canJump, safeStep = null) {
    const world = World.getWorld();
    const body = player.getBoundingBox();
    const clear = (box) => world.noBlockCollision(player, box);
    const step = player.maxUpStep();
    const samples = Math.ceil(length / 0.4);
    for (let i = 1; i <= samples; i++) {
        const offset = (length * i) / samples;
        if (safeStep && !safeStep({ x: player.getX() + dx * offset, y: player.getY(), z: player.getZ() + dz * offset })) return BLOCKED;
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

export class MeleeMovement {
    constructor(clickDelay, safeStep) {
        this.clickDelay = clickDelay;
        this.safeStep = safeStep;
        this.reset();
    }

    reset() {
        this.target = null;
        this.direction = null;
        this.previous = null;
    }

    move(target, position, distance) {
        if (distance.distance >= 1.5) return this.reset();
        const tick = Number(World.getTime());
        const now = Date.now();
        const id = String(target.getUUID());
        if (this.target !== id || tick > this.lastTick + 1 || tick < this.lastTick) {
            this.reset();
            this.target = id;
            this.sample = { x: target.getLastX(), z: target.getLastZ() };
            this.reactAt = now + this.clickDelay();
        }
        this.lastTick = tick;

        // Sample displacement over the reaction window so packet jitter doesn't flip the strafe every tick.
        if (now >= this.reactAt) {
            const dx = this.sample.x - position.x;
            const dz = this.sample.z - position.z;
            const length = Math.hypot(dx, dz);
            this.direction = length > 0.05 && length < 3 ? { x: dx / length, z: dz / length } : { x: 0, z: 0 };
            this.sample = position;
            this.reactAt = now + this.clickDelay();
        }
        const player = Player.getPlayer();
        if (!this.direction || !player.onGround()) return;
        const gap = Math.max(0.01, distance.distanceFlat);
        const awayX = (Player.getX() - position.x) / gap;
        const awayZ = (Player.getZ() - position.z) / gap;
        const yaw = Player.getYaw();
        const options = [];
        for (let turn = 180; turn > -180; turn -= 45) {
            const angle = ((yaw + turn) * Math.PI) / 180;
            const x = -Math.sin(angle);
            const z = Math.cos(angle);
            const away = x * awayX + z * awayZ;
            // A head-on charge calls for a sidestep instead of walking straight into the boss.
            if (away < -0.25) continue;
            const counter = x * this.direction.x + z * this.direction.z;
            const alignment = this.previous ? x * this.previous.x + z * this.previous.z : 0;
            options.push({ turn, x, z, score: counter + 0.6 * away + 0.2 * alignment });
        }
        options.sort((a, b) => b.score - a.score);
        this.previous = null;
        for (const option of options) {
            if (stride(player, option.x, option.z, 1.2, 0.65, false, this.safeStep) === BLOCKED) continue;
            this.previous = option;
            Client.setKey('sprint', false);
            Movement.setKeysForStraightLine(option.turn, false, false);
            return;
        }
    }
}

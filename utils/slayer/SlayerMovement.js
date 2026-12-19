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

export function movementDirections() {
    const yaw = Player.getYaw();
    const directions = [];
    for (let turn = 180; turn > -180; turn -= 45) {
        const angle = ((yaw + turn) * Math.PI) / 180;
        directions.push({ turn, x: -Math.sin(angle), z: Math.cos(angle) });
    }
    return directions;
}

export class MeleeMovement {
    constructor(config, safeStep) {
        this.clickDelay = config.clickDelay;
        this.startDistance = config.movementRange.low;
        this.stopDistance = config.movementRange.high;
        this.safeStep = safeStep;
        this.retryBlocked = config.type === 'Enderman';
        this.reset();
    }

    reset() {
        this.target = null;
        this.direction = null;
        this.previous = null;
        this.progress = null;
        this.blocked = [];
    }

    observe(target, distance) {
        if (!target || this.target !== String(target.getUUID()) || distance > this.stopDistance) this.reset();
        return !!target && (this.target !== null || distance < this.startDistance);
    }

    checkProgress(player, tick) {
        this.blocked = this.blocked.filter((dir) => tick < dir.until);
        const last = this.progress;
        if (!last) return;
        const advance = (player.getX() - last.x) * last.dir.x + (player.getZ() - last.z) * last.dir.z;
        if (advance >= 0.1) this.progress = null;
        else if (tick - last.tick >= (player.horizontalCollision ? 2 : 5)) {
            // Sneaking and entity collisions can stop a stride that passed the block checks.
            this.blocked.push({ x: last.dir.x, z: last.dir.z, until: tick + 10 });
            this.previous = null;
            this.progress = null;
        }
    }

    move(target, position, distance) {
        if (!this.observe(target, distance.distance)) return false;
        const tick = Number(World.getTime());
        const now = Date.now();
        if (!this.target || tick > this.lastTick + 1 || tick < this.lastTick) {
            this.reset();
            this.target = String(target.getUUID());
            this.sample = { x: target.getLastX(), z: target.getLastZ() };
            this.reactAt = now + this.clickDelay();
        }
        this.lastTick = tick;
        Client.stopMovement();
        Client.setKey('sprint', false);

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
        if (!this.direction || !player.onGround()) {
            this.progress = null;
            return true;
        }
        if (this.retryBlocked) this.checkProgress(player, tick);
        const gap = Math.max(0.01, distance.distanceFlat);
        const awayX = (Player.getX() - position.x) / gap;
        const awayZ = (Player.getZ() - position.z) / gap;
        const options = [];
        for (const { turn, x, z } of movementDirections()) {
            const away = x * awayX + z * awayZ;
            if (away < -0.25 || this.blocked.some((dir) => x * dir.x + z * dir.z > 0.85)) continue;
            const counter = x * this.direction.x + z * this.direction.z;
            const alignment = this.previous ? x * this.previous.x + z * this.previous.z : 0;
            const score = counter + (this.retryBlocked ? 1.4 : 0.6) * away + 0.2 * alignment;
            options.push({ turn, x, z, score });
        }
        options.sort((a, b) => b.score - a.score);
        const findStep = (length) => options.find(({ x, z }) => stride(player, x, z, length, 0.65, false, this.safeStep) === WALK);
        const step = findStep(1.2) || (this.retryBlocked ? findStep(0.65) || findStep(0.35) : null);
        this.previous = step;
        if (!step) {
            this.progress = null;
            return true;
        }
        const dir = this.progress?.dir;
        if (this.retryBlocked && (!dir || dir.x * step.x + dir.z * step.z < 0.85)) {
            this.progress = { x: player.getX(), z: player.getZ(), tick, dir: step };
        }
        Movement.setKeysForStraightLine(step.turn, false, false);
        return true;
    }
}

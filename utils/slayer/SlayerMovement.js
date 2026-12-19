import { Direction, VoxelShapes } from '../Constants';
import { Movement } from '../player/Movement';

export const BLOCKED = -1;
export const WALK = 0;
export const JUMP = 1;

// Check the player's width along the next stride. A clear eye-level ray can still hide a step or a hole.
export function stride(player, dx, dz, length, drop, canJump, safeStep = null, start = null) {
    const world = World.getWorld();
    const x = start ? start.x : player.getX();
    const z = start ? start.z : player.getZ();
    let body = player.getBoundingBox();
    if (start) body = body.move(x - player.getX(), 0, z - player.getZ());
    const clear = (box) => world.noBlockCollision(player, box);
    const step = player.maxUpStep();
    const samples = Math.ceil(length / 0.4);
    for (let i = 1; i <= samples; i++) {
        const offset = (length * i) / samples;
        if (safeStep && !safeStep({ x: x + dx * offset, y: player.getY(), z: z + dz * offset })) return BLOCKED;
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

export const MAX_DROP = 5;
const VERTICAL = Direction.UP.getAxis();
const STEP = 0.4;

export function scanGround(option, minDistance, safeStep, maxDrop = MAX_DROP, visit = null) {
    const player = Player.getPlayer();
    const world = World.getWorld();
    const origin = player.getBoundingBox().setMaxY(player.getY() + 1.8);
    let dy = 0;
    let stop = Math.ceil(minDistance / STEP);
    // Look farther only to finish checking the braking distance after a drop.
    for (let step = 1; step <= Math.max(12, stop) && step <= 24; step++) {
        const distance = step * STEP;
        const x = option.x * distance;
        const z = option.z * distance;
        const body = origin.move(x, dy, z);
        if (!world.noBlockCollision(player, body)) break;
        const probe = -maxDrop - 0.1 - dy;
        const blocks = world.getBlockCollisions(player, body.expandTowards(0, probe, 0));
        const descent = VoxelShapes.collide(VERTICAL, body, blocks, probe);
        // The player can still straddle the edge after the centre of the feet has cleared it.
        const support = VoxelShapes.collide(VERTICAL, body.deflate(0.18, 0, 0.18), blocks, probe);
        if (dy + support < -maxDrop) break;
        dy += descent;
        if (!safeStep({ x: player.getX() + x, y: player.getY() + dy, z: player.getZ() + z })) break;
        if (descent < 0) {
            // Releasing movement at the edge still leaves several ticks of horizontal drift.
            const ticks = Math.ceil(Math.sqrt((-2 * dy) / player.getGravity())) + 1;
            const speed = Math.max(player.getSpeed() * 1.2, Math.hypot(Player.getMotionX(), Player.getMotionZ()));
            const drift = (speed * (1 - 0.91 ** ticks)) / 0.09;
            stop = Math.max(stop, step + Math.ceil(drift / STEP));
        }
        if (step < stop || descent !== support) continue;
        if (!visit || visit({ dy, body: body.move(0, descent, 0) }, x, z, distance)) return true;
    }
    return false;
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

const MIN_TURN_GAP = 0.55;
const EXIT_LENGTH = 1.6;

export class MeleeMovement {
    constructor(config, safeStep) {
        this.clickDelay = config.clickDelay;
        this.startDistance = config.movementRange.low;
        this.stopDistance = config.movementRange.high;
        this.safeStep = safeStep;
        this.retryBlocked = config.type === 'Enderman';
        this.canDescend = this.retryBlocked && !config.sneak;
        this.reset();
    }

    reset() {
        this.target = null;
        this.direction = null;
        this.previous = null;
        this.progress = null;
        this.blocked = [];
        this.detour = null;
        this.nextSearch = 0;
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
            this.detour = null;
            this.previous = null;
            this.progress = null;
        }
    }

    canWalk(player, dir, length, start = null) {
        return stride(player, dir.x, dir.z, length, 0.65, false, this.safeStep, start) === WALK;
    }

    findDetour(player, position, options, tick) {
        if (tick < this.nextSearch) return null;
        this.nextSearch = tick + 4;
        let best = null;
        for (const entry of options) {
            if (entry.away >= -0.25) continue;
            for (const length of [0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4]) {
                const x = player.getX() + entry.x * length;
                const z = player.getZ() + entry.z * length;
                const dx = x - position.x;
                const dz = z - position.z;
                const gap = Math.hypot(dx, dz);
                // A turn inside the boss's hitbox leaves us pushing against it.
                if (gap < MIN_TURN_GAP || !this.canWalk(player, entry, length)) break;
                // Check the way out from the turning point before giving up any distance.
                for (const exit of options) {
                    if (entry.x * exit.x + entry.z * exit.z < -0.01 || dx * exit.x + dz * exit.z < -0.25 * gap) continue;
                    const score = Math.hypot(dx + exit.x * EXIT_LENGTH, dz + exit.z * EXIT_LENGTH) - length * 0.25;
                    if (best && score <= best.score) continue;
                    if (!this.canWalk(player, exit, EXIT_LENGTH, { x, z })) continue;
                    best = { x, z, entry, exit, score, until: tick + 40 };
                }
            }
        }
        return best;
    }

    followDetour(player, options, gap, tick) {
        const plan = this.detour;
        if (tick >= plan.until) return null;
        const dx = player.getX() - plan.x;
        const dz = player.getZ() - plan.z;
        const remaining = -(dx * plan.entry.x + dz * plan.entry.z);
        if (remaining <= 0 || gap < MIN_TURN_GAP) plan.turning = true;
        if (plan.turning && dx * plan.exit.x + dz * plan.exit.z >= 1.2) return null;
        const heading = plan.turning ? plan.exit : plan.entry;
        const length = plan.turning ? 0.35 : Math.min(0.35, remaining);
        // The camera follows the boss, so a held key would curve back into the corner.
        const alignment = (dir) => dir.x * heading.x + dir.z * heading.z;
        return options
            .filter((dir) => alignment(dir) > 0.65 && (!plan.turning || dir.away >= -0.25))
            .sort((a, b) => alignment(b) - alignment(a))
            .find((dir) => this.canWalk(player, dir, length));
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
            this.detour = null;
            return true;
        }
        if (this.retryBlocked) this.checkProgress(player, tick);
        const gap = Math.max(0.01, distance.distanceFlat);
        const awayX = (Player.getX() - position.x) / gap;
        const awayZ = (Player.getZ() - position.z) / gap;
        const options = movementDirections().filter((dir) => !this.blocked.some((blocked) => dir.x * blocked.x + dir.z * blocked.z > 0.85));
        for (const dir of options) {
            dir.away = dir.x * awayX + dir.z * awayZ;
            const counter = dir.x * this.direction.x + dir.z * this.direction.z;
            const alignment = this.previous ? dir.x * this.previous.x + dir.z * this.previous.z : 0;
            dir.score = counter + (this.retryBlocked ? 1.4 : 0.6) * dir.away + 0.2 * alignment;
        }
        options.sort((a, b) => b.score - a.score);
        // Short sideways steps on a ledge can alternate forever without increasing the gap.
        const findStep = (length) => options.find((dir) => dir.away >= (length < 1.2 ? 0.15 : -0.25) && this.canWalk(player, dir, length));
        let step = this.detour && this.followDetour(player, options, gap, tick);
        if (!step) {
            this.detour = null;
            step = findStep(1.2);
            if (!step && this.canDescend && player.getY() - position.y > 0.65) {
                const drop = Math.min(MAX_DROP, player.getY() - position.y);
                step = options.find((dir) => dir.away > 0.1 && scanGround(dir, 1.2, this.safeStep, drop));
            }
            if (!step && this.retryBlocked) step = findStep(0.65);
            if (!step && this.retryBlocked) {
                this.detour = this.findDetour(player, position, options, tick);
                step = this.detour?.entry || findStep(0.35);
            }
        }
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

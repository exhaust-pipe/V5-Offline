import { Direction, Vec3d, VoxelShapes } from '../Constants';
import { Movement } from '../player/Movement';

export const BLOCKED = -1;
export const WALK = 0;
export const JUMP = 1;

const JUMP_STRENGTH = net.minecraft.world.entity.ai.attributes.Attributes.JUMP_STRENGTH;
const SIDES = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];

export function jumpArc(player, floor) {
    const gravity = player.getGravity();
    let speed = player.onGround() ? player.getAttributeValue(JUMP_STRENGTH) + player.getJumpBoostPower() : Player.getMotionY();
    let y = Player.getY() - floor;
    let peak = y;
    let ticks = 0;
    do {
        y += speed;
        peak = Math.max(peak, y);
        speed = (speed - gravity) * 0.98;
        ticks++;
    } while (y > 0 && ticks < 40);
    return { ticks, peak, height: peak + 1.85 };
}

export function upcomingPathNodes(player, path) {
    const x = player.getX() - 0.5;
    const y = player.getY() - 1;
    const z = player.getZ() - 0.5;
    let best = 2;
    let index = -1;
    for (let i = 0; i < path.length; i++) {
        const node = path[i];
        if (Math.abs(node.y - y) > 0.5) continue;
        const distance = Math.hypot(node.x - x, node.z - z);
        if (distance > best) continue;
        best = distance;
        index = i;
        if (best < 0.5) break;
    }
    return index < 0 ? [] : path.slice(index + 1, index + 7);
}

export function findMobExit(player, target, safeStep, previous, stuck, next) {
    const world = World.getWorld();
    const body = player.getBoundingBox();
    const clear = (box) => world.noBlockCollision(player, box);
    const centerX = Math.floor(player.getX()) + 0.5;
    const centerZ = Math.floor(player.getZ()) + 0.5;
    const floor = player.getY();
    // The first step around a wall can lead directly away from the mob.
    const goal = next ? { x: next.x + 0.5, z: next.z + 0.5 } : (previous?.landing ?? target);
    let peak;
    const jumpFrom = (startX, startZ, box) => {
        let best = null;
        let bestDistance = Infinity;
        for (const [dx, dz] of SIDES) {
            const x = Math.floor(startX) + 0.5 + dx;
            const z = Math.floor(startZ) + 0.5 + dz;
            const crossing = box.expandTowards(x - startX, 0, z - startZ);
            if (clear(crossing) || clear(crossing.move(0, player.maxUpStep(), 0))) {
                if (!stuck) return null;
                continue;
            }
            if (previous && previous.x === x && previous.z === z) continue;
            if (next && (goal.x - centerX) * (x - centerX) + (goal.z - centerZ) * (z - centerZ) <= 0) continue;
            peak ??= jumpArc(player, floor).peak;
            for (let rise = 1; rise <= peak; rise += 0.5) {
                if (!clear(box.expandTowards(0, rise, 0))) break;
                if (!clear(crossing.move(0, rise, 0))) continue;
                if (clear(box.move(x - startX, rise - 0.5, z - startZ))) break;
                const exit = { x, y: floor + rise, z };
                const distance = goal ? Math.hypot(goal.x - x, goal.z - z) : rise;
                if (distance < bestDistance && safeStep(exit)) {
                    best = exit;
                    bestDistance = distance;
                }
                break;
            }
        }
        return best;
    };

    const exit = jumpFrom(player.getX(), player.getZ(), body);
    if (exit || !stuck) return exit;

    // A trench can have headroom only at the other end. Walk there only if it has a usable exit.
    for (const [dx, dz] of SIDES) {
        for (let steps = 1; steps <= 3; steps++) {
            const x = centerX + dx * steps;
            const z = centerZ + dz * steps;
            const offsetX = x - player.getX();
            const offsetZ = z - player.getZ();
            const ahead = body.move(offsetX, 0, offsetZ);
            if (!clear(body.expandTowards(offsetX, 0, offsetZ)) || clear(ahead.move(0, -0.1, 0)) || !safeStep({ x, y: floor, z })) break;
            const landing = jumpFrom(x, z, ahead);
            if (landing) return { x, y: floor, z, landing, walkUntil: Date.now() + 1500 };
        }
    }
    return null;
}

// Smoothing a tight bend can aim straight through a barrier. Follow the walkable part of the original path.
export function findWalkExit(player, nodes, safeStep, drop = 0.6) {
    const floor = player.getY();
    const body = player.getBoundingBox();
    const world = World.getWorld();
    for (let i = nodes.length - 1; i >= 0; i--) {
        const point = nodes[i];
        const x = point.x + 0.5;
        const z = point.z + 0.5;
        const dx = x - player.getX();
        const dz = z - player.getZ();
        const length = Math.hypot(dx, dz);
        const y = point.y + 1;
        if (y - floor > player.maxUpStep() || floor - y > drop || length < 0.6 || length > 5.5 || !safeStep({ x, y, z })) continue;
        if (!world.noBlockCollision(player, body.move(0, Math.max(0, y - floor), 0).expandTowards(dx, 0, dz))) continue;
        if (stride(player, dx / length, dz / length, length, drop, false, safeStep) === WALK) return { x, y, z, walkUntil: Date.now() + 1500 };
    }
    return null;
}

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
        if (safeStep && !safeStep({ x: x + dx * offset, y: body.minY, z: z + dz * offset })) return BLOCKED;
        const ahead = body.move(dx * offset, 0, dz * offset);
        if (clear(ahead)) {
            if (clear(ahead.expandTowards(0, -drop, 0))) return BLOCKED;
            continue;
        }
        const raised = ahead.move(0, step, 0);
        if (clear(raised)) {
            // Several walkable treads in one stride can add up to more than maxUpStep().
            const blocks = world.getBlockCollisions(player, raised.expandTowards(0, -step, 0));
            const rise = step + VoxelShapes.collide(VERTICAL, raised, blocks, -step);
            body = body.move(0, rise, 0);
            continue;
        }
        if (!canJump) return BLOCKED;
        // A jump measured from the next tread can fall short when taken from the current floor.
        if (body.minY > player.getY()) return WALK;
        const peak = jumpArc(player, player.getY()).peak;
        const overhead = world.getBlockCollisions(player, body.expandTowards(0, peak, 0));
        const rise = VoxelShapes.collide(VERTICAL, body, overhead, peak);
        if (rise <= step || !clear(ahead.move(0, rise, 0))) return BLOCKED;
        // Re-evaluate the next stair from the new floor after landing.
        return offset <= 1.2 ? JUMP : WALK;
    }
    return WALK;
}

export const MAX_DROP = 5;
const VERTICAL = Direction.UP.getAxis();
const STEP = 0.4;
const NO_ENTITY_COLLISIONS = java.util.Collections.emptyList();

export function clipMotion(player, motion, body = player.getBoundingBox()) {
    return net.minecraft.world.entity.Entity.collideBoundingBox(player, motion, body, World.getWorld(), NO_ENTITY_COLLISIONS);
}

export function scanGround(option, minDistance, safeStep, maxDrop = MAX_DROP, visit = null, slide = false) {
    const player = Player.getPlayer();
    const world = World.getWorld();
    const origin = player.getBoundingBox().setMaxY(player.getY() + 1.8);
    const dx = option.x * STEP;
    const dz = option.z * STEP;
    const motion = slide && new Vec3d(dx, 0, dz);
    let x = 0;
    let z = 0;
    let dy = 0;
    let distance = 0;
    let stop = minDistance;
    // Look farther only to finish checking the braking distance after a drop.
    for (let step = 1; step <= 24 && (step <= 12 || distance < stop); step++) {
        let body = origin.move(x + dx, dy, z + dz);
        if (world.noBlockCollision(player, body)) {
            x += dx;
            z += dz;
            distance += STEP;
        } else {
            if (!motion) break;
            // Facing the boss can angle every available key combination into a corridor wall.
            const delta = clipMotion(player, motion, origin.move(x, dy, z));
            const advance = delta.horizontalDistance();
            if (advance < STEP / 2) break;
            x += delta.x();
            z += delta.z();
            distance += advance;
            body = origin.move(x, dy, z);
            if (!world.noBlockCollision(player, body)) break;
        }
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
            stop = Math.max(stop, distance + drift);
        }
        if (distance + 1e-6 < stop || descent !== support) continue;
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
        this.canDescend = !config.sneak;
        this.reset();
    }

    reset() {
        this.retreat = null;
        this.resetSteps();
    }

    resetSteps() {
        this.target = null;
        this.direction = null;
        this.previous = null;
        this.progress = null;
        this.blocked = [];
        this.detour = null;
        this.nextSearch = 0;
    }

    observe(target, distance) {
        if (!target || (this.target && this.target !== String(target.getUUID()))) this.reset();
        else if (this.target && distance > this.stopDistance) this.resetSteps();
        return !!target && distance <= this.stopDistance && (this.startDistance === 0 || this.target !== null || distance < this.startDistance);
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
        this.checkProgress(player, tick);
        const gap = Math.max(0.01, distance.distanceFlat);
        const awayX = (Player.getX() - position.x) / gap;
        const awayZ = (Player.getZ() - position.z) / gap;
        const options = movementDirections().filter((dir) => !this.blocked.some((blocked) => dir.x * blocked.x + dir.z * blocked.z > 0.85));
        for (const dir of options) {
            dir.away = dir.x * awayX + dir.z * awayZ;
            const counter = dir.x * this.direction.x + dir.z * this.direction.z;
            const alignment = this.previous ? dir.x * this.previous.x + dir.z * this.previous.z : 0;
            dir.score = counter + 1.4 * dir.away + 0.2 * alignment;
        }
        options.sort((a, b) => b.score - a.score);
        // Short sideways steps on a ledge can alternate forever without increasing the gap.
        const findStep = (length) => options.find((dir) => dir.away >= (length < 1.2 ? 0.15 : -0.25) && this.canWalk(player, dir, length));
        let step = this.detour && this.followDetour(player, options, gap, tick);
        if (!step) {
            this.detour = null;
            step = findStep(1.2);
            const y = player.getY();
            if (!step && this.canDescend && !Player.isSneaking() && y - position.y > 0.65) {
                const drop = Math.min(MAX_DROP, y - position.y);
                step = options.find((dir) => dir.away > 0.1 && scanGround(dir, 1.2, this.safeStep, drop));
            }
            if (!step) step = findStep(0.65);
            if (!step) {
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
        if (!dir || dir.x * step.x + dir.z * step.z < 0.85) {
            this.progress = { x: player.getX(), z: player.getZ(), tick, dir: step };
        }
        this.retreat = step.away > 0 ? { x: step.x, z: step.z, outOfReachSince: null } : null;
        Movement.setKeysForStraightLine(step.turn, false, false);
        return true;
    }
}

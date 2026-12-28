import { Movement } from '../../../utils/player/Movement';
import { jumpArc, MAX_DROP, movementDirections, scanGround } from '../../../utils/slayer/SlayerMovement';
import { setSneak } from '../../../utils/slayer/SlayerTerrain';
import { CombatBot } from '../CombatBot';

const CLEAR_HEIGHT = 7;
const WALK_HEIGHT = 1.8;
const HEADROOM_MARGIN = 0.15;
const STRAFE_HEIGHT = 4;
const MIN_DISTANCE = 4;
const STEP = 0.4;
const STILL = { x: 0, z: 0 };
const AIR_DRAG = 0.91;
const AIR_INPUT = 0.02;
const DEFAULT_FRICTION = 0.6;
const GROUND_DRIFT = 1 / (1 - DEFAULT_FRICTION * AIR_DRAG);
const EDGE_MARGIN = 0.35;
const safeStep = (point) => CombatBot.isRoamPositionSafe(point);
const scanOpening = (option, visit) => scanGround(option, 0.8, safeStep, MAX_DROP, visit, true);
const frictionBelow = (world, player) => world.getBlockState(player.getBlockPosBelowThatAffectsMyMovement()).getBlock().getFriction();

export function protectLaserLanding(player, ground) {
    const grounded = player.onGround();
    const jump = grounded && Client.isKeyDown('space');
    const forward = Number(Client.isKeyDown('w')) - Number(Client.isKeyDown('s'));
    const side = Number(Client.isKeyDown('d')) - Number(Client.isKeyDown('a'));
    const vx = Player.getMotionX();
    const vz = Player.getMotionZ();
    if (grounded && !forward && !side && !vx && !vz) return;

    const world = World.getWorld();
    const friction = grounded ? frictionBelow(world, player) : 1;
    const drag = friction * AIR_DRAG;
    let landing = 1;
    let stop = 1 / (1 - drag);
    if (!grounded || jump) {
        // The takeoff tick still uses ground friction. Leave room to slide after touching down.
        const ticks = jumpArc(player, ground.y).ticks - 1;
        const remaining = AIR_DRAG ** ticks;
        landing = 1 + drag * ((1 - remaining) / (1 - AIR_DRAG));
        stop = landing + drag * remaining * GROUND_DRIFT;
    }

    const x = player.getX();
    const z = player.getZ();
    const feet = player
        .getBoundingBox()
        .deflate(0.18, 0, 0.18)
        .setMinY(ground.y - MAX_DROP - 0.01)
        .setMaxY(ground.y);
    const supported = (dx, dz) => safeStep({ x: x + dx, y: ground.y, z: z + dz }) && !world.noBlockCollision(player, feet.move(dx, 0, dz));
    const safe = (speedX, speedZ) => {
        const speed = Math.hypot(speedX, speedZ);
        if (!speed) return supported(0, 0);
        const padded = stop + Math.min(stop, EDGE_MARGIN / speed);
        return supported(speedX * landing, speedZ * landing) && supported(speedX * stop, speedZ * stop) && supported(speedX * padded, speedZ * padded);
    };
    if (forward || side) {
        const yaw = (Player.getYaw() * Math.PI) / 180;
        const angle = yaw + Math.atan2(side, forward);
        const sprint = forward > 0 && (player.isSprinting() || Client.isKeyDown('sprint'));
        const impulse = jump && sprint ? 0.2 : 0;
        const speed = grounded ? player.getSpeed() * (DEFAULT_FRICTION / friction) ** 3 : AIR_INPUT * (sprint ? 1.3 : 1);
        const dx = vx - Math.sin(angle) * speed - Math.sin(yaw) * impulse;
        const dz = vz + Math.cos(angle) * speed + Math.cos(yaw) * impulse;
        if (safe(dx, dz)) return;
        Client.stopMovement();
        Client.setKey('sprint', false);
    }

    if (safe(vx, vz)) {
        if (jump) Client.setKey('space', true);
        return;
    }
    if (grounded) {
        Client.stopMovement();
        Client.setKey('sprint', false);
        setSneak(true);
        return;
    }
    // Releasing keys cannot cancel existing velocity, even outside the optional strafe window.
    if (supported(0, 0)) Movement.setKeysForStraightLineCoords(x - vx, player.getY(), z - vz, false, false);
    else if (ground.x !== x || ground.z !== z) Movement.setKeysForStraightLineCoords(ground.x, player.getY(), ground.z, false, false);
}

function directions(center, rotation, previous) {
    const dx = Player.getX() - center.x;
    const dz = Player.getZ() - center.z;
    const radius = Math.max(0.01, Math.hypot(dx, dz));
    const choices = movementDirections();
    for (const option of choices) {
        option.away = (dx * option.x + dz * option.z) / radius;
        // Bearing increases from +X toward +Z. Its opposite tangent is (dz, -dx).
        option.counter = (rotation * (dz * option.x - dx * option.z)) / radius;
        option.alignment = previous ? option.x * previous.x + option.z * previous.z : 0;
        option.score = option.counter + 0.15 * option.alignment + (radius < MIN_DISTANCE ? 0.35 : 0.1) * option.away;
    }
    return choices.sort((a, b) => b.score - a.score);
}

export class LaserMovement {
    constructor(clickDelay) {
        this.clickDelay = clickDelay;
        this.takeoff = null;
        this.blocked = null;
        this.previous = null;
        this.explored = [];
        this.nextSearchAt = 0;
    }

    move(center, lasers, jump, now) {
        Client.stopMovement();
        Client.setKey('sprint', false);
        setSneak(false);
        const player = Player.getPlayer();
        const grounded = player.onGround();
        const takeoff = this.takeoff;
        if (takeoff) {
            if (grounded && !takeoff.airborne && now - takeoff.at < 150) return;
            const hitCeiling = player.verticalCollision && !player.verticalCollisionBelow;
            if ((grounded && !takeoff.airborne) || hitCeiling) {
                this.blocked = { x: takeoff.x, z: takeoff.z, until: now + 1500 };
                this.nextSearchAt = 0;
                this.takeoff = null;
            } else if (grounded) this.takeoff = null;
            else takeoff.airborne = true;
        }
        if (grounded) {
            if (this.floor !== Player.getY()) {
                this.explored.length = 0;
                this.nextSearchAt = 0;
            }
            this.floor = Player.getY();
            if (this.blocked && (now >= this.blocked.until || !this.nearBlocked(0, 0))) this.blocked = null;
        } else if (!this.takeoff || now < this.takeoff.moveAt || Player.getY() - this.floor <= STRAFE_HEIGHT) return;

        this.player = player;
        this.world = World.getWorld();
        // Keep the landing checks at takeoff height while the player is in the air.
        const body = player.getBoundingBox();
        this.body = grounded ? body : body.move(0, this.floor - Player.getY(), 0).setMaxY(this.floor + WALK_HEIGHT);
        const arc = jumpArc(player, this.floor);
        const height = Math.max(CLEAR_HEIGHT, arc.height);
        const options = directions(center, lasers.rotation, this.previous);
        if (grounded) {
            if (this.blocked || !this.supported(0, 0) || !this.clear(0, 0, arc.height)) {
                return this.seekOpening(options, height, arc.height, now);
            }
            if (jump) {
                arc.drag = frictionBelow(this.world, player) * AIR_DRAG;
                if (!this.predictLanding(STILL, arc, arc.height)) {
                    // Give momentum two ticks to decay, then move even if something keeps pushing us.
                    this.brakeAt ??= now;
                    if (now - this.brakeAt < 100 && Math.hypot(Player.getMotionX(), Player.getMotionZ()) > 0.05) return;
                    return this.seekOpening(options, height, arc.height, now);
                }
            } else if (height > arc.height && !this.clear(0, 0, height)) return this.seekOpening(options, height, null, now);
            this.brakeAt = null;
            this.opening = null;
            this.explored.length = 0;
            this.nextSearchAt = 0;
            if (!jump) {
                this.previous = null;
                if (Math.hypot(Player.getX() - center.x, Player.getZ() - center.z) < MIN_DISTANCE) {
                    const away = options.sort((a, b) => b.away - a.away).find((option) => option.away > 0.1 && this.walkable(option, height, 1.6));
                    if (away) this.press(away);
                }
                return;
            }
            lasers.jump(now);
            this.takeoff = { x: Player.getX(), z: Player.getZ(), at: now, moveAt: now + this.clickDelay(), airborne: false };
            return;
        }

        const dx = Player.getX() - center.x;
        const dz = Player.getZ() - center.z;
        if (player.horizontalCollision || Math.hypot(dx, dz) < MIN_DISTANCE || Math.hypot(takeoff.x - center.x, takeoff.z - center.z) < MIN_DISTANCE) return;
        for (const option of options) {
            if (option.counter < 0.5 || option.away < -1e-6) continue;
            const landing = this.predictLanding(option, arc, height);
            if (!landing || dx * (landing.x - Player.getX()) + dz * (landing.z - Player.getZ()) < -1e-6) continue;
            if (lasers.canLand(center, takeoff, landing, arc.ticks)) return this.press(option);
        }
    }

    press(option) {
        this.previous = option;
        Movement.setKeysForStraightLine(option.turn, false, false);
    }

    clear(dx, dz, height, fromX = dx, fromZ = dz) {
        const body = this.body.move(dx, 0, dz).expandTowards(fromX - dx, 0, fromZ - dz);
        return this.world.noBlockCollision(this.player, body) && this.headroom(body, height);
    }

    headroom(body, height) {
        if (height <= WALK_HEIGHT) return true;
        // Leave room for drift near overhangs without widening the path used to walk out from under them.
        const overhead = body
            .setMaxY(body.minY + height)
            .setMinY(body.maxY)
            .inflate(HEADROOM_MARGIN, 0, HEADROOM_MARGIN);
        return this.world.noBlockCollision(this.player, overhead);
    }

    supported(dx, dz) {
        const point = { x: Player.getX() + dx, y: this.floor, z: Player.getZ() + dz };
        if (!safeStep(point)) return false;
        const feet = this.body.move(dx, -0.65, dz).deflate(0.18, 0, 0.18).setMaxY(this.floor);
        return !this.world.noBlockCollision(this.player, feet);
    }

    walkable(option, height, length) {
        for (let d = STEP; d <= length; d += STEP) {
            const x = option.x * d;
            const z = option.z * d;
            if (!this.clear(x, z, height) || !this.supported(x, z)) return false;
        }
        return true;
    }

    nearBlocked(dx, dz) {
        return this.blocked && Math.hypot(Player.getX() + dx - this.blocked.x, Player.getZ() + dz - this.blocked.z) < 0.65;
    }

    seekOpening(options, height, minimum, now) {
        if (now >= this.nextSearchAt) {
            this.nextSearchAt = now + 150;
            this.opening = null;
            const px = Player.getX();
            const pz = Player.getZ();
            const visited = (dx, dz, radius) => this.explored.some((p) => Math.hypot(px + dx - p.x, pz + dz - p.z) < radius);
            if (minimum && !visited(0, 0, 0.6)) this.explored.push({ x: px, z: pz });
            let best = Infinity;
            let escape = null;
            let bestEscape = -Infinity;
            for (const option of options) {
                scanOpening(option, (point, x, z, distance) => {
                    // A short retreat through an already visited spot may be the only way out of a corner.
                    if (minimum) {
                        const preference = point.dy < -0.65 ? 3 : visited(x, z, 1.1) ? -4 : 0;
                        const score = Math.min(distance, 1.6) + option.alignment + 0.3 * option.score + preference;
                        if (score > bestEscape) {
                            escape = option;
                            bestEscape = score;
                        }
                    }
                    if (this.nearBlocked(x, z)) return false;
                    const open = this.headroom(point.body, height);
                    if (!open && (!minimum || minimum === height || !this.headroom(point.body, minimum))) return false;
                    const cost = distance - option.score * 0.3 + (open ? 0 : 6);
                    if (cost < best) {
                        this.opening = option;
                        best = cost;
                    }
                    return open;
                });
            }
            this.opening ??= escape;
        }
        if (!this.opening) return;
        const { x, z } = this.opening;
        const next = options.sort((a, b) => (b.x - a.x) * x + (b.z - a.z) * z)[0];
        if (scanOpening(next)) this.press(next);
        else this.nextSearchAt = 0;
    }

    predictLanding(option, arc, height) {
        // Only commit one tick of input, then predict the remaining drift.
        let vx = Player.getMotionX() + option.x * AIR_INPUT;
        let vz = Player.getMotionZ() + option.z * AIR_INPUT;
        let x = 0;
        let z = 0;
        let lastX = 0;
        let lastZ = 0;
        let traveled = 0;
        for (let tick = 0; tick < arc.ticks; tick++) {
            const drag = tick === 0 ? (arc.drag ?? AIR_DRAG) : AIR_DRAG;
            x += vx;
            z += vz;
            traveled += Math.hypot(vx, vz);
            vx *= drag;
            vz *= drag;
            if (traveled < 0.25 && tick + 1 < arc.ticks) continue;
            traveled = 0;
            if (!this.clear(x, z, height, lastX, lastZ) || !this.supported(x, z)) return null;
            lastX = x;
            lastZ = z;
        }
        return { x: Player.getX() + x, y: this.floor, z: Player.getZ() + z };
    }
}

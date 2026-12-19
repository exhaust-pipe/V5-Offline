import { Movement } from '../../../utils/player/Movement';
import { movementDirections } from '../../../utils/slayer/SlayerMovement';
import { CombatBot } from '../CombatBot';

const JUMP_STRENGTH = net.minecraft.world.entity.ai.attributes.Attributes.JUMP_STRENGTH;
const CLEAR_HEIGHT = 7;
const WALK_HEIGHT = 1.8;
const HEADROOM_MARGIN = 0.15;
const STRAFE_HEIGHT = 4;
const STEP = 0.4;
const STILL = { x: 0, z: 0 };

function jumpArc(player, floor) {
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
    return { ticks, height: peak + 1.85 };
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
        option.score = option.counter + 0.15 * option.alignment + (radius < 4 ? 0.35 : 0.1) * option.away;
    }
    return choices.sort((a, b) => b.score - a.score);
}

export class LaserMovement {
    constructor(clickDelay) {
        this.clickDelay = clickDelay;
        this.takeoff = null;
        this.blocked = null;
        this.previous = null;
        this.nextSearchAt = 0;
    }

    move(center, lasers, jump, now) {
        Client.stopMovement();
        Client.setKey('sprint', false);
        Client.setKey('shift', false);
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
                const friction = this.world.getBlockState(player.getBlockPosBelowThatAffectsMyMovement()).getBlock().getFriction();
                arc.drag = friction * 0.91;
                if (!this.safeFlight(STILL, arc, arc.height)) {
                    // Give momentum two ticks to decay, then move even if something keeps pushing us.
                    this.brakeAt ??= now;
                    if (now - this.brakeAt < 100 && Math.hypot(Player.getMotionX(), Player.getMotionZ()) > 0.05) return;
                    return this.seekOpening(options, height, arc.height, now);
                }
            } else if (height > arc.height && !this.clear(0, 0, height)) return this.seekOpening(options, height, null, now);
            this.brakeAt = null;
            this.opening = null;
            this.nextSearchAt = 0;
            if (!jump) {
                this.previous = null;
                if (Math.hypot(Player.getX() - center.x, Player.getZ() - center.z) < 4) {
                    const away = options.sort((a, b) => b.away - a.away).find((option) => option.away > 0.1 && this.walkable(option, height, 1.6));
                    if (away) this.press(away);
                }
                return;
            }
            lasers.jump(now);
            this.takeoff = { x: Player.getX(), z: Player.getZ(), at: now, moveAt: now + this.clickDelay(), airborne: false };
            return;
        }

        const safe = (option) => this.safeFlight(option, arc, arc.height);
        const opposite = options.filter((option) => option.counter > 0.25);
        const strafe = opposite.find((option) => this.safeFlight(option, arc, height)) || opposite.find(safe);
        if (strafe) this.press(strafe);
        else if (!safe(STILL)) {
            const brake = options.find(safe);
            if (!brake) return;
            this.press(brake);
        }
    }

    press(option) {
        this.previous = option;
        Movement.setKeysForStraightLine(option.turn, false, false);
    }

    clear(dx, dz, height, fromX = dx, fromZ = dz) {
        const body = this.body.move(dx, 0, dz).expandTowards(fromX - dx, 0, fromZ - dz);
        if (!this.world.noBlockCollision(this.player, body)) return false;
        if (height <= WALK_HEIGHT) return true;
        // Leave room for drift near overhangs without widening the path used to walk out from under them.
        const overhead = body
            .setMaxY(this.floor + height)
            .setMinY(body.maxY)
            .inflate(HEADROOM_MARGIN, 0, HEADROOM_MARGIN);
        return this.world.noBlockCollision(this.player, overhead);
    }

    supported(dx, dz) {
        const point = { x: Player.getX() + dx, y: this.floor, z: Player.getZ() + dz };
        if (!CombatBot.isRoamPositionSafe(point)) return false;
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

    hasStoppingRoom(option) {
        return this.supported(option.x * STEP * 2, option.z * STEP * 2);
    }

    seekOpening(options, height, minimum, now) {
        if (now >= this.nextSearchAt) {
            this.nextSearchAt = now + 150;
            this.opening = null;
            let best = Infinity;
            let escape = null;
            let bestEscape = -Infinity;
            for (const option of options) {
                if (!this.hasStoppingRoom(option)) continue;
                for (let step = 1; step <= 12; step++) {
                    const distance = step * STEP;
                    const x = option.x * distance;
                    const z = option.z * distance;
                    if (!this.clear(x, z, WALK_HEIGHT) || !this.supported(x, z)) break;
                    // A long roof or a corner may hide every opening from the current position.
                    const score = Math.min(distance, 1.6) + option.alignment + 0.3 * option.score;
                    if (minimum && score > bestEscape) {
                        escape = option;
                        bestEscape = score;
                    }
                    if (this.nearBlocked(x, z)) continue;
                    const open = this.clear(x, z, height);
                    if (!open && (!minimum || minimum === height || !this.clear(x, z, minimum))) continue;
                    const cost = distance - option.score * 0.3 + (open ? 0 : 6);
                    if (cost < best) {
                        this.opening = option;
                        best = cost;
                    }
                    if (open) break;
                }
            }
            this.opening ??= escape;
        }
        if (!this.opening) return;
        const { x, z } = this.opening;
        const next = options.sort((a, b) => (b.x - a.x) * x + (b.z - a.z) * z)[0];
        if (this.walkable(next, WALK_HEIGHT, STEP) && this.hasStoppingRoom(next)) this.press(next);
        else this.nextSearchAt = 0;
    }

    safeFlight(option, arc, height) {
        // Only commit one tick of input, then predict the remaining drift.
        let vx = Player.getMotionX() + option.x * 0.02;
        let vz = Player.getMotionZ() + option.z * 0.02;
        let x = 0;
        let z = 0;
        let lastX = 0;
        let lastZ = 0;
        let traveled = 0;
        for (let tick = 0; tick < arc.ticks; tick++) {
            const drag = tick === 0 ? (arc.drag ?? 0.91) : 0.91;
            x += vx;
            z += vz;
            traveled += Math.hypot(vx, vz);
            vx *= drag;
            vz *= drag;
            if (traveled < 0.25 && tick + 1 < arc.ticks) continue;
            traveled = 0;
            if (!this.clear(x, z, height, lastX, lastZ) || !this.supported(x, z)) return false;
            lastX = x;
            lastZ = z;
        }
        return true;
    }
}

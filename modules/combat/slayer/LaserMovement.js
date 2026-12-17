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
        const alignment = previous ? option.x * previous.x + option.z * previous.z : 0;
        option.score = option.counter + 0.15 * alignment + (radius < 4 ? 0.35 : 0.1) * option.away;
    }
    return choices.sort((a, b) => b.score - a.score);
}

export class LaserMovement {
    constructor(clickDelay) {
        this.clickDelay = clickDelay;
        this.moveAt = null;
        this.previous = null;
        this.nextSearchAt = 0;
    }

    move(center, lasers, jump, now) {
        Client.stopMovement();
        Client.setKey('sprint', false);
        Client.setKey('shift', false);
        const player = Player.getPlayer();
        const grounded = player.onGround();
        if (grounded) {
            this.moveAt = null;
            this.floor = Player.getY();
        } else if (this.moveAt === null || now < this.moveAt || Player.getY() - this.floor <= STRAFE_HEIGHT) return;

        this.player = player;
        this.world = World.getWorld();
        // Keep the landing checks at takeoff height while the player is in the air.
        this.body = player
            .getBoundingBox()
            .move(0, this.floor - Player.getY(), 0)
            .setMaxY(this.floor + WALK_HEIGHT);
        const arc = jumpArc(player, this.floor);
        const height = Math.max(CLEAR_HEIGHT, arc.height);
        const options = directions(center, lasers.rotation, this.previous);
        if (grounded) {
            if (!this.clear(0, 0, height)) {
                const fits = this.clear(0, 0, arc.height);
                if (!jump || !fits) {
                    this.seekOpening(options, height, fits ? null : arc.height, now);
                    return;
                }
            }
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
            const friction = this.world.getBlockState(player.getBlockPosBelowThatAffectsMyMovement()).getBlock().getFriction();
            arc.drag = friction * 0.91;
            if (!this.safeFlight(STILL, arc, arc.height)) return;
            lasers.jump(now);
            this.moveAt = now + this.clickDelay();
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
            .setMinY(this.floor + WALK_HEIGHT)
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

    seekOpening(options, height, minimum, now) {
        if (now >= this.nextSearchAt) {
            this.nextSearchAt = now + 150;
            this.opening = null;
            let best = Infinity;
            for (const option of options) {
                if (!this.walkable(option, WALK_HEIGHT, 0.8)) continue;
                for (let step = 1; step <= 12; step++) {
                    const distance = step * STEP;
                    const x = option.x * distance;
                    const z = option.z * distance;
                    if (!this.clear(x, z, WALK_HEIGHT) || !this.supported(x, z)) break;
                    const open = this.clear(x, z, height);
                    if (!open && (!minimum || !this.clear(x, z, minimum))) continue;
                    const cost = distance - option.score * 0.3 + (open ? 0 : 6);
                    if (cost < best) {
                        this.opening = option;
                        best = cost;
                    }
                    if (open) break;
                }
            }
        }
        if (!this.opening) return;
        const { x, z } = this.opening;
        const next = options.sort((a, b) => (b.x - a.x) * x + (b.z - a.z) * z)[0];
        if (this.walkable(next, WALK_HEIGHT, 0.8)) this.press(next);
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

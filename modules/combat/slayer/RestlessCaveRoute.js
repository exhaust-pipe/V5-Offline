import { BP, Direction } from '../../../utils/Constants';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';
import { getPlayerEyePosition, testPointNative } from '../../../utils/Raytrace';
import { findAbilitySlot } from '../../../utils/slayer/SlayerItems';
import { MAX_ATTEMPTS } from '../../../utils/slayer/SlayerMacro';
import { subArea } from '../../../utils/Utils';

const ENTRANCE = [-629, 89, 44];
const WALL_X = [-630, -629, -631];
const WALL_Z = 46;
const SWIM_STEP_MS = 1800;
const SIDES = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
];
const near = (point, radius, height) =>
    Math.hypot(Player.getX() - point[0], Player.getZ() - point[2]) <= radius && Math.abs(Player.getY() - point[1]) <= height;

function walkGoals(point, preferDry) {
    const [x, y, z] = point;
    const goals = [];
    for (const [dx, dz] of [[0, 0], ...SIDES]) {
        for (const ground of [y - 1, y, y + 1]) {
            if (!Pathfinder.isWalkColumnValid(x + dx, ground, z + dz)) continue;
            goals.push([x + dx, ground, z + dz]);
            break;
        }
    }
    if (!goals.length) return [point];
    if (!preferDry) return goals;
    const world = World.getWorld();
    const dry = goals.filter((goal) => !world.isWaterAt(new BP(goal[0], goal[1] + 1, goal[2])));
    return dry.length ? dry : goals;
}

// Walking requires solid support. Search the connected water surface so a nearby bank behind a wall isn't mistaken for an exit.
function shorePath(point, blocked) {
    const world = World.getWorld();
    const y = Math.floor(Player.getY());
    const start = { x: Math.floor(Player.getX()), z: Math.floor(Player.getZ()), steps: 0 };
    if (world.isWaterAt(new BP(start.x, y + 1, start.z))) return [];

    const clear = (pos) => {
        const state = world.getBlockState(pos);
        return state.getFluidState().isEmpty() && state.getCollisionShape(world, pos).isEmpty();
    };
    const distance = (node) => Math.hypot(node.x + 0.5 - point[0], node.z + 0.5 - point[2]);
    const queue = [start];
    const seen = new Set([`${start.x},${start.z}`]);
    let shore = null;
    let closest = start;
    let best = Infinity;
    for (let i = 0; i < queue.length; i++) {
        const from = queue[i];
        if (from.steps >= 10) break;
        for (const [dx, dz] of SIDES) {
            const x = from.x + dx;
            const z = from.z + dz;
            const key = `${x},${z}`;
            if (seen.has(key) || blocked.has(key)) continue;
            seen.add(key);
            const above = new BP(x, y + 1, z);
            if (!world.hasChunkAt(above) || !clear(new BP(x, y + 2, z))) continue;
            const raised = !clear(above);
            if (raised && !clear(new BP(x, y + 3, z))) continue;
            const floor = raised ? above : new BP(x, y, z);
            const state = world.getBlockState(floor);
            const next = { x, z, key, from, steps: from.steps + 1 };
            if (!raised && world.isWaterAt(floor) && state.getCollisionShape(world, floor).isEmpty()) {
                queue.push(next);
                if (distance(next) < distance(closest)) closest = next;
            } else if (state.isFaceSturdy(world, floor, Direction.UP)) {
                const cost = next.steps + distance(next) * 0.8 + (raised ? 4 : 0);
                if (cost >= best) continue;
                best = cost;
                shore = next;
            }
        }
    }

    const path = [];
    for (let node = shore || closest; node.from; node = node.from) path.push(node);
    return path.reverse();
}

export function inRestlessFarm(config) {
    return near(config.destination, 5, 5) || (config.boundaryCheck(Player.getX(), Player.getY(), Player.getZ()) && subArea() === 'Restless Cave');
}

function wallOpen() {
    return WALL_X.some((x) => Pathfinder.isBlockWalkable(x, 90, WALL_Z) && Pathfinder.isBlockWalkable(x, 91, WALL_Z));
}

function wallAim() {
    const eye = getPlayerEyePosition(true);
    for (const x of WALL_X) {
        for (const y of [90, 91, 92]) {
            const point = [x + 0.5, y + 0.5, WALL_Z + 0.05];
            if (Math.hypot(point[0] - eye.x, point[1] - eye.y, point[2] - eye.z) > 4.5) continue;
            if (testPointNative(x, y, WALL_Z, point, eye)) return point;
        }
    }
    return null;
}

export class RestlessCaveRoute {
    constructor(config, combatSlot, clickDelay) {
        this.destination = config.destination;
        this.combatSlot = combatSlot;
        this.clickDelay = clickDelay;
        this.toCave = near(ENTRANCE, 9, 3) ? Player.getZ() >= WALL_Z + 1 : subArea() === 'Restless Cave' || near(this.destination, 5, 5);
        this.pathAttempts = 0;
        this.pathDeadline = 0;
        this.retryAt = 0;
        this.swim = null;
        this.waterAvoid = [];
        this.wallDeadline = 0;
        this.tntSlot = -1;
        this.blastUntil = 0;
    }

    stop() {
        if (Pathfinder.isPathing()) Pathfinder.resetPath();
        Client.stopMovement();
        Client.setKey('sprint', false);
        Rotations.stop();
        if (this.tntSlot !== -1 && Player.getPlayer()) ensureHeldSlot(this.combatSlot);
        this.tntSlot = -1;
        this.pathDeadline = 0;
        this.swim = null;
    }

    tick() {
        if (Client.isInGui()) return this.stop();
        const now = Date.now();
        if (this.toCave) {
            if (!this.approach(this.destination, 'Restless Cave', 5, 5, now)) return;
            this.stop();
            this.arrived = true;
            return;
        }
        if (!this.approach(ENTRANCE, 'the cave entrance', 1.75, 2, now)) return;
        if (this.pathDeadline) this.stop();
        if (wallOpen()) {
            this.stop();
            this.pathAttempts = 0;
            this.retryAt = 0;
            this.waterAvoid = [];
            this.toCave = true;
            return;
        }
        this.openWall(now);
    }

    approach(point, name, radius, height, now) {
        const player = Player.getPlayer();
        const inWater = player.isInWater();
        if (this.swim && player.onGround() && !inWater) {
            this.stop();
            this.retryAt = 0;
            this.pathAttempts = Math.max(0, this.pathAttempts - 1);
        }
        if (!this.swim && player.onGround() && near(point, radius, height)) return true;
        const canSwim = inWater && this.waterAvoid.length < MAX_ATTEMPTS;
        // A queued recalculation has already discarded the walk path and would restart from the bottom.
        if (Pathfinder.isPathing() && now < this.pathDeadline && !(canSwim && Pathfinder.pathRetryPending)) return false;
        if (this.pathDeadline || this.tntSlot !== -1) {
            this.stop();
            this.retryAt = now + 1000;
        }
        if (!this.swim && canSwim) {
            this.wallDeadline = 0;
            this.waterAvoid.push([Player.getX(), Player.getY(), Player.getZ()]);
            this.swim = { until: now + 12000, path: [], blocked: new Set(), nextScan: now };
            this.status = 'Swimming to shore';
        }
        if (this.swim) {
            if (now < this.swim.until) {
                this.swimToShore(point, now);
                return false;
            }
            this.stop();
        }
        if (now < this.retryAt) return false;
        if (++this.pathAttempts > MAX_ATTEMPTS) {
            this.pathFailed = true;
            this.error = 'Could not reach ' + name;
            return false;
        }
        this.status = `Walking to ${name} (${this.pathAttempts}/${MAX_ATTEMPTS})`;
        this.pathDeadline = now + 60000;
        // A neighboring goal can be one block away from the route's arrival check.
        Pathfinder.findPath(walkGoals(point, this.pathAttempts === 1), null, {
            allowWarpStarts: false,
            avoidPoints: this.waterAvoid,
            walkArrivalRadius: radius - 1,
            walkArrivalHeightTolerance: height - 1,
        });
        return false;
    }

    swimToShore(point, now) {
        const swim = this.swim;
        const step = swim.path[0];
        if (step && Math.hypot(Player.getX() - step.x - 0.5, Player.getZ() - step.z - 0.5) < 0.35) {
            swim.path.shift();
            swim.stepUntil = now + SWIM_STEP_MS;
        } else if (step && now >= swim.stepUntil) {
            swim.blocked.add(step.key);
            swim.path = [];
        }
        if (!swim.path.length && now >= swim.nextScan && Player.getPlayer().isInWater()) {
            swim.path = shorePath(point, swim.blocked);
            swim.nextScan = now + 500;
            swim.stepUntil = now + SWIM_STEP_MS;
        }
        const target = swim.path[0];
        if (target) {
            const x = target.x + 0.5;
            const z = target.z + 0.5;
            Rotations.lookAtVector([x, Player.getY() + 1.6, z]);
            Movement.setKeysForStraightLineCoords(x, Player.getY(), z, false, false);
        } else {
            Client.stopMovement();
            Rotations.stop();
        }
        Client.setKey('space', true);
    }

    openWall(now) {
        if (!this.wallDeadline) this.wallDeadline = now + 20000;
        if (now >= this.wallDeadline) {
            this.error = 'The Restless Cave wall did not open';
            return;
        }
        if (now < this.blastUntil) return;
        this.status = 'Opening the Restless Cave wall';
        const slot = findAbilitySlot('InfiniBoom™ TNT', 'InfiniBoom TNT', 'Superboom TNT');
        if (slot < 0) {
            this.error = 'Keep InfiniBoom™ TNT or Superboom TNT in the hotbar to open Restless Cave';
            return;
        }
        const point = wallAim();
        if (!point) return;
        Rotations.lookAtVector(point, { precision: 1 });
        if (!ensureHeldSlot(slot) || this.tntSlot !== slot) {
            this.tntSlot = slot;
            this.clickAt = now + this.clickDelay();
            return;
        }
        if (now < this.clickAt) return;
        const hit = Player.lookingAt();
        if (!(hit instanceof Block) || hit.z !== WALL_Z || !WALL_X.includes(hit.x) || hit.y < 90 || hit.y > 92) return;
        Client.rightClick();
        this.status = 'Waiting for the cave wall to open';
        this.blastUntil = now + 5000;
        this.clickAt = this.blastUntil + this.clickDelay();
    }
}

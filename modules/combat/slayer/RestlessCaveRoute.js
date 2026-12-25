import { BP } from '../../../utils/Constants';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Rotations } from '../../../utils/player/Rotations';
import { getPlayerEyePosition, testPointNative } from '../../../utils/Raytrace';
import { findAbilitySlot } from '../../../utils/slayer/SlayerItems';
import { MAX_ATTEMPTS } from '../../../utils/slayer/SlayerMacro';
import { subArea } from '../../../utils/Utils';

const ENTRANCE = [-629, 89, 44];
const WALL_X = [-630, -629, -631];
const WALL_Z = 46;
const near = (point, radius, height) =>
    Math.hypot(Player.getX() - point[0], Player.getZ() - point[2]) <= radius && Math.abs(Player.getY() - point[1]) <= height;

function walkGoals(point) {
    const [x, y, z] = point;
    const goals = [];
    for (const [dx, dz] of [
        [0, 0],
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
    ]) {
        for (const ground of [y - 1, y, y + 1]) {
            if (!Pathfinder.isWalkColumnValid(x + dx, ground, z + dz)) continue;
            goals.push([x + dx, ground, z + dz]);
            break;
        }
    }
    if (!goals.length) return [point];
    const world = World.getWorld();
    const dry = goals.filter(([gx, ground, gz]) => !world.isWaterAt(new BP(gx, ground + 1, gz)));
    return dry.length ? dry : goals;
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
            this.toCave = true;
            return;
        }
        this.openWall(now);
    }

    approach(point, name, radius, height, now) {
        if (Player.getPlayer().onGround() && near(point, radius, height)) return true;
        if (Pathfinder.isPathing() && now < this.pathDeadline) return false;
        if (this.pathDeadline || this.tntSlot !== -1) {
            this.stop();
            this.retryAt = now + 1000;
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
        Pathfinder.findPath(walkGoals(point), null, {
            allowWarpStarts: false,
            walkArrivalRadius: radius - 1,
            walkArrivalHeightTolerance: height - 1,
        });
        return false;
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

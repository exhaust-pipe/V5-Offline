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
const near = ([x, y, z], radius, height) => Math.hypot(Player.getX() - x, Player.getZ() - z) <= radius && Math.abs(Player.getY() - y) <= height;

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
        const grounded = Player.getPlayer().onGround();
        if (this.toCave) {
            if (!grounded || !near(this.destination, 5, 5)) return this.walk(this.destination, 'Restless Cave', 5, 5, now);
            this.stop();
            this.arrived = true;
            return;
        }
        if (!grounded || !near(ENTRANCE, 1.75, 2)) return this.walk(ENTRANCE, 'the cave entrance', 1.5, 2, now);
        if (this.pathDeadline) this.stop();
        if (wallOpen()) {
            this.stop();
            this.pathAttempts = 0;
            this.toCave = true;
            return;
        }
        this.openWall(now);
    }

    walk([x, y, z], name, radius, height, now) {
        this.status = 'Walking to ' + name;
        if (Pathfinder.isPathing() && now < this.pathDeadline) return;
        if (this.pathDeadline || this.tntSlot !== -1) {
            this.stop();
            this.retryAt = now + 1000;
        }
        if (now < this.retryAt) return;
        if (++this.pathAttempts > MAX_ATTEMPTS) {
            this.pathFailed = true;
            this.error = 'Could not reach ' + name;
            return;
        }
        this.pathDeadline = now + 60000;
        const ground = [y, y - 1, y + 1].find((groundY) => Pathfinder.isWalkColumnValid(x, groundY, z)) ?? y;
        Pathfinder.findPath([[x, ground, z]], null, {
            allowWarpStarts: false,
            walkArrivalRadius: radius,
            walkArrivalHeightTolerance: height - Math.abs(ground - y),
            silent: true,
        });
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

import { Blocks, BP } from '../../../utils/Constants';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';
import { subArea } from '../../../utils/Utils';

const PIT = [
    [-537, 101, -269],
    [-536, 101, -268],
    [-538, 101, -271],
];
const PLATFORM = [
    [-627, 14, -275],
    [-628, 15, -276],
];
const END_PORTAL = [-562, 6, -314];
const PORTAL_APPROACH = [END_PORTAL, [-562, 7, -313], [-561, 7, -314]];
const GATES = [
    { minZ: -272, maxZ: -267, entrance: [-613, 5, -270] },
    { minZ: -283, maxZ: -278, entrance: [-613, 5, -281] },
];
const distance = (x, z) => Math.hypot(Player.getX() - x, Player.getZ() - z);
const near = (point, radius) => distance(point[0] + 0.5, point[2] + 0.5) <= radius && Math.abs(Player.getY() - point[1] - 1) <= 2;

export function inEndFarm(config) {
    const x = Player.getX();
    const y = Player.getY();
    const z = Player.getZ();
    if (!config.boundaryCheck(x, y, z)) return false;
    const named = subArea() === config.area;
    // The entrance and the landing are both inside the mob search bounds.
    if (config.area === 'Void Sepulture') return !near(END_PORTAL, 4) && (named || near(config.destination, 4.5));
    if (config.area === "Dragon's Nest") return y < 13 && (x < -630 || near(config.destination, 5) || (named && (z < -285 || z > -265)));
    return named || near(config.destination, 8);
}

function walkGoals(points) {
    const goals = [];
    for (const [x, y, z] of points) {
        for (const ground of [y, y - 1, y + 1, y + 2]) {
            if (Pathfinder.isWalkColumnValid(x, ground, z)) {
                goals.push([x, ground, z]);
                break;
            }
        }
    }
    return goals.length ? goals : points;
}

function stopMovement() {
    Client.stopMovement();
    Client.setKey('sprint', false);
    Client.setKey('shift', false);
    Rotations.stop();
}

function steer(x, z, jump) {
    Client.setKey('shift', false);
    Client.setKey('sprint', jump);
    Rotations.lookAtVector([x, Player.getY() + 1.3, z]);
    Movement.setKeysForStraightLineCoords(x, Player.getY(), z, false, false);
    Client.setKey('space', (jump || Player.getPlayer().horizontalCollision) && Player.getPlayer().onGround());
}

function portalCenter() {
    const [x, y, z] = END_PORTAL;
    const world = World.getWorld();
    for (const dx of [0, -1, 1]) {
        for (const dz of [0, -1, 1]) {
            if (Blocks.END_PORTAL.equals(world.getBlockState(new BP(x + dx, y, z + dz)).getBlock())) {
                return { x: x + dx + 0.5, z: z + dz + 0.5 };
            }
        }
    }
    return { x: x + 0.5, z: z + 0.5 };
}

// A landing halfway down the shaft needs another jump, sometimes from the side of the ledge.
function findDrop(blocked) {
    const x = Math.floor(Player.getX());
    const y = Math.floor(Player.getY());
    const z = Math.floor(Player.getZ());
    let best = null;
    let score = Infinity;
    for (let dx = -5; dx <= 3; dx++) {
        for (let dz = -4; dz <= 4; dz++) {
            const cost = Math.hypot(dx, dz) + Math.abs(z + dz + 269) * 0.3 + (dx >= 0 ? 2 : 0);
            if (cost >= score || (!dx && !dz)) continue;
            if (blocked && blocked.x === x + dx + 0.5 && blocked.z === z + dz + 0.5) continue;
            const clear = (dy) => Pathfinder.isBlockWalkable(x + dx, y + dy, z + dz);
            if (!clear(-1) || !clear(-2) || !clear(-3) || !clear(0) || !clear(1)) continue;
            best = { x: x + dx + 0.5, z: z + dz + 0.5 };
            score = cost;
        }
    }
    return best;
}

export class EndermanRoute {
    constructor(config) {
        this.config = config;
        this.status = 'Approaching ' + config.area;
        this.pathDeadline = 0;
        this.attempts = 0;
        this.gate = null;
        this.manualUntil = 0;
        this.manualAttempts = 0;
        this.nextDropAt = 0;
        this.descending = Player.getY() >= 35;
    }

    cancelPath() {
        this.pathDeadline = 0;
        if (Pathfinder.isPathing()) Pathfinder.resetPath();
        stopMovement();
    }

    tick() {
        const now = Date.now();
        if (inEndFarm(this.config)) {
            this.cancelPath();
            this.arrived = Player.getPlayer().onGround();
            return;
        }
        if (Client.isInGui()) {
            this.cancelPath();
            this.manualUntil = 0;
            return;
        }
        if (this.descending) {
            if (Player.getY() >= 35) return this.descend(now);
            this.cancelPath();
            this.descending = false;
            this.manualUntil = 0;
            this.manualAttempts = 0;
            this.attempts = 0;
        }
        if (this.config.area === "Dragon's Nest") this.dragon(now);
        else if (this.config.area === 'Void Sepulture') this.sepulture(now);
        else this.hideout(now);
    }

    approach(points, reached, name, now) {
        if (now < this.manualUntil) return true;
        if (this.manualUntil) {
            this.cancelPath();
            this.manualUntil = 0;
            this.portal = null;
            this.drop = null;
            if (this.gate) this.gate = this.gate === GATES[0] ? GATES[1] : GATES[0];
            if (++this.manualAttempts >= 4) this.error = 'Could not pass ' + name;
            return false;
        }
        if (reached) {
            this.cancelPath();
            this.manualUntil = now + (this.descending ? 20000 : 5000);
            this.status = name;
            return true;
        }

        if (Pathfinder.isPathing() && now < this.pathDeadline) return false;
        if (!Player.getPlayer().onGround()) return false;
        if (this.pathDeadline) this.cancelPath();
        if (++this.attempts > 4) {
            this.error = 'Could not approach ' + name;
            return false;
        }
        this.status = 'Walking to ' + name;
        this.pathDeadline = now + 45000;
        Pathfinder.findPath(walkGoals(points), null, {
            allowWarpStarts: false,
            walkArrivalRadius: 1.5,
            walkArrivalHeightTolerance: 2,
            silent: true,
        });
        return false;
    }

    descend(now) {
        const inShaft = Player.getY() < 100 && distance(-545, -269) < 16;
        if (!this.approach(PIT, inShaft || PIT.some((point) => near(point, 2.5)), 'End shaft', now)) return;
        const grounded = Player.getPlayer().onGround();
        if (inShaft && grounded && now >= this.nextDropAt) {
            this.drop = findDrop(Player.getPlayer().horizontalCollision ? this.drop : null);
            this.nextDropAt = now + 600;
        }
        if (this.drop && distance(this.drop.x, this.drop.z) < 0.55) this.drop = null;
        if (this.drop) steer(this.drop.x, this.drop.z, true);
        else if (grounded || Player.getX() > -546) steer(Math.min(-548, Player.getX() - 3), -268.5, true);
        else stopMovement();
    }

    dragon(now) {
        if (
            !this.approach(
                PLATFORM,
                PLATFORM.some((point) => near(point, 2.5)),
                'Dragon platform',
                now
            )
        )
            return;
        steer(-636, -275.5, true);
    }

    sepulture(now) {
        if (!this.approach(PORTAL_APPROACH, near(END_PORTAL, 3.25), 'Void portal', now)) return;
        if (!this.portal) this.portal = portalCenter();
        const { x, z } = this.portal;
        const nextDistance = Math.hypot(Player.getX() + Player.getMotionX() - x, Player.getZ() + Player.getMotionZ() - z);
        if (distance(x, z) < 0.35 || nextDistance < 0.3) stopMovement();
        else steer(x, z, false);
    }

    hideout(now) {
        const y = Player.getY();
        const x = Player.getX();
        const z = Player.getZ();
        const gates = this.gate ? [this.gate] : GATES;
        const gate = gates.find((entry) => x > -616 && x <= -611 && y >= 5 && y <= 11 && z >= entry.minZ && z <= entry.maxZ);
        const entrances = gates.map((entry) => entry.entrance);
        if (!this.approach(entrances, !!gate, 'Hideout portal', now)) return;
        if (!this.gate) this.gate = gate;
        const centerZ = this.gate.entrance[2] + 0.5;
        if (Math.abs(x + 615.5) <= 0.3 && Math.abs(z - centerZ) <= 1.8) stopMovement();
        else steer(-615.5, centerZ, false);
    }
}

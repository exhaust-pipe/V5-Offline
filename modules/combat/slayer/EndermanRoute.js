import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';
import { BLOCKED, JUMP, stride } from '../../../utils/slayer/SlayerMovement';
import { subArea } from '../../../utils/Utils';
import { CombatBot } from '../CombatBot';
import { stopMovement, walkToCenter } from './EndMovement';

const PIT = [
    [-537, 101, -269],
    [-536, 101, -268],
    [-538, 101, -271],
];
const PLATFORM = [
    [-627, 14, -275],
    [-628, 15, -276],
];
const DRAGON_GATE = [
    [-594, 21, -275],
    [-594, 22, -276],
    [-592, 22, -276],
];
const GATE_TIMEOUT_MS = 20000;
const GATE_COLUMNS = [-276, -275, -277];
const PORTAL_CENTER = [-562.5, 6, -314.5];
export const VOID_RETURN_PORTAL = [-567, 6, -319];
const END_PORTAL = PORTAL_CENTER.map(Math.floor);
const PORTAL_APPROACH = [END_PORTAL, [-562, 7, -315], [-563, 7, -314], [-562, 7, -314]];
const PORTAL_SIDES = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
];
const GATE_X = -616;
const GATES = [
    { minZ: -272, maxZ: -267, entrance: [-613, 5, -270] },
    { minZ: -283, maxZ: -278, entrance: [-613, 5, -281] },
];
const insideGate = (gate, y, z) => y >= 5 && y <= 11 && z >= gate.minZ && z <= gate.maxZ;
const distance = (x, z) => Math.hypot(Player.getX() - x, Player.getZ() - z);
const near = (point, radius) => distance(point[0] + 0.5, point[2] + 0.5) <= radius && Math.abs(Player.getY() - point[1] - 1) <= 2;
export const atVoidEntrance = (radius = 4) => near(END_PORTAL, radius);

export function isVoidReturn(x, y, z, toX, toY, toZ) {
    const [px, py, pz] = VOID_RETURN_PORTAL;
    return (
        Math.abs(y - py) <= 2 &&
        Math.hypot(x - px - 0.5, z - pz - 0.5) <= 2 &&
        Math.abs(toY - PORTAL_CENTER[1] - 1) <= 2 &&
        Math.hypot(toX - PORTAL_CENTER[0], toZ - PORTAL_CENTER[2]) <= 4 &&
        Math.hypot(toX - x, toZ - z) > 3
    );
}

export function isPortalTeleport(config, details, entering) {
    const { fromX: x, fromY: y, fromZ: z, toX, toY, toZ } = details;
    if (config.area === 'Void Sepulture' && isVoidReturn(x, y, z, toX, toY, toZ)) return true;
    if (!entering || !config.boundaryCheck(toX, toY, toZ)) return false;
    if (config.area === 'Void Sepulture') {
        return (
            Math.hypot(x - PORTAL_CENTER[0], z - PORTAL_CENTER[2]) <= 1.5 &&
            Math.abs(y - PORTAL_CENTER[1]) <= 1.5 &&
            Math.hypot(toX - PORTAL_CENTER[0], toZ - PORTAL_CENTER[2]) > 4
        );
    }
    return config.area === 'Zealot Bruiser Hideout' && Math.floor(x) === GATE_X && GATES.some((gate) => insideGate(gate, y, z));
}

export function inEndFarm(config) {
    const x = Player.getX();
    const y = Player.getY();
    const z = Player.getZ();
    if (!config.boundaryCheck(x, y, z)) return false;
    const named = subArea() === config.area;
    // The entrance and the landing are both inside the mob search bounds.
    if (config.area === 'Void Sepulture') return !atVoidEntrance() && (named || near(config.destination, 4.5));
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

function portalExit(now) {
    const player = Player.getPlayer();
    const ground = Math.floor(player.getY()) - 1;
    const exit = (dx, dz) => {
        const x = PORTAL_CENTER[0] + dx * 2;
        const z = PORTAL_CENTER[2] + dz * 2;
        if (![ground, ground + 1, ground - 1].some((y) => Pathfinder.isWalkColumnValid(Math.floor(x), y, Math.floor(z)))) return null;
        const length = distance(x, z);
        const step = stride(player, (x - player.getX()) / length, (z - player.getZ()) / length, length, 1.1, true);
        if (step === BLOCKED) return null;
        return { x, z, jump: step === JUMP ? true : undefined, until: now + 1000 };
    };
    for (const side of PORTAL_SIDES) {
        const target = exit(side[0], side[1]);
        if (target) return target;
    }
    return null;
}

function steer(x, z, jump) {
    Client.setKey('shift', false);
    Client.setKey('sprint', jump);
    Rotations.lookAtVector([x, Player.getY() + 1.3, z]);
    Movement.setKeysForStraightLineCoords(x, Player.getY(), z, false, false);
    Client.setKey('space', (jump || Player.getPlayer().horizontalCollision) && Player.getPlayer().onGround());
}

function dragonGateBlock(z) {
    // The gate can change material as it takes damage. Check the two blocks needed to cross.
    for (let x = Math.min(-594, Math.floor(Player.getX())); x >= -602; x--) {
        for (const y of [24, 23]) {
            if (!Pathfinder.isBlockWalkable(x, y, z)) return { x, y, z };
        }
    }
    return null;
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
    constructor(config, combatSlot) {
        this.config = config;
        this.combatSlot = combatSlot;
        this.status = 'Approaching ' + config.area;
        this.pathDeadline = 0;
        this.attempts = 0;
        this.gate = null;
        this.manualUntil = 0;
        this.manualAttempts = 0;
        this.nextDropAt = 0;
        this.descending = Player.getY() >= 35;
        this.passedDragonGate = config.area === 'Void Sepulture';
    }

    cancelPath() {
        this.pathDeadline = 0;
        if (Pathfinder.isPathing()) Pathfinder.resetPath();
        stopMovement();
    }

    finishLeg() {
        this.cancelPath();
        this.manualUntil = 0;
        this.manualAttempts = 0;
        this.attempts = 0;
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
            this.gateDeadline = 0;
            return;
        }
        if (this.descending) {
            if (Player.getY() >= 35) return this.descend(now);
            this.finishLeg();
            this.descending = false;
        }
        if (!this.passedDragonGate && !this.crossDragonGate(now)) return;
        if (this.config.area === "Dragon's Nest") this.dragon(now);
        else if (this.config.area === 'Void Sepulture') this.sepulture(now);
        else this.hideout(now);
    }

    approach(points, reached, name, now) {
        if (now < this.manualUntil) return true;
        if (this.manualUntil) {
            this.cancelPath();
            this.manualUntil = 0;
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

    crossDragonGate(now) {
        const x = Player.getX();
        const y = Player.getY();
        if (x < -602 || (x < -585 && y < 15)) {
            this.passedDragonGate = true;
            this.finishLeg();
            return true;
        }
        if (!this.gateDeadline) {
            const atGate = x <= -590 && Math.abs(Player.getZ() + 275.5) <= 4 && y >= 21 && y <= 26;
            if (!this.approach(DRAGON_GATE, atGate, 'Dragon gate', now)) return false;
            this.gateDeadline = now + GATE_TIMEOUT_MS;
            this.gateColumn = 0;
            this.aimSince = now;
        }
        if (now >= this.gateDeadline) {
            this.cancelPath();
            this.switchLobby = true;
            return false;
        }
        const center = dragonGateBlock(GATE_COLUMNS[0]);
        if (!center) {
            this.status = 'Crossing Dragon gate';
            steer(-603.5, -275.5, false);
            return false;
        }
        this.status = 'Opening Dragon gate';
        if (now - this.aimSince >= 900) {
            this.gateColumn = (this.gateColumn + 1) % GATE_COLUMNS.length;
            this.aimSince = now;
        }
        const block = this.gateColumn ? dragonGateBlock(GATE_COLUMNS[this.gateColumn]) || center : center;
        if (distance(block.x + 1, block.z + 0.5) > 3.25) {
            steer(block.x + 2.5, block.z + 0.5, false);
            return false;
        }
        Client.stopMovement();
        Client.setKey('sprint', false);
        Rotations.lookAtVector([block.x + 0.95, block.y + 0.5, block.z + 0.5], { precision: 1 });
        if (!ensureHeldSlot(this.combatSlot) || now < CombatBot.nextAttackAt || !Player.getHeldItem()) return false;
        const hit = Player.lookingAt();
        if (hit instanceof Block && hit.x === block.x && hit.y === block.y && hit.z === block.z) {
            CombatBot.clickMouse(now, 0);
            this.aimSince = now;
        }
        return false;
    }

    dragon(now) {
        const atPlatform = PLATFORM.some((point) => near(point, 2.5));
        if (!this.approach(PLATFORM, atPlatform, 'Dragon platform', now)) return;
        steer(-636, -275.5, true);
    }

    sepulture(now) {
        if (!this.approach(PORTAL_APPROACH, near(END_PORTAL, 3.75), 'Void portal', now)) return;
        const [x, , z] = PORTAL_CENTER;
        const gap = distance(x, z);
        // A return can land on the trigger itself. Leave it before trying to enter again.
        if (gap >= 0.45 || !Player.getPlayer().onGround()) this.centerSince = null;
        else if (!this.centerSince) this.centerSince = now;
        else if (now - this.centerSince >= 800 && !this.stepOut) {
            this.stepOut = portalExit(now);
            this.centerSince = null;
        }
        if (this.stepOut && now < this.stepOut.until && gap < 1.65) return walkToCenter(this.stepOut.x, this.stepOut.z, this.stepOut.jump);
        this.stepOut = null;
        walkToCenter(x, z);
    }

    hideout(now) {
        const y = Player.getY();
        const x = Player.getX();
        const z = Player.getZ();
        const gates = this.gate ? [this.gate] : GATES;
        const gate = gates.find((entry) => x > GATE_X && x <= GATE_X + 5 && insideGate(entry, y, z));
        const entrances = gates.map((entry) => entry.entrance);
        if (!this.approach(entrances, !!gate, 'Hideout portal', now)) return;
        if (!this.gate) this.gate = gate;
        const centerX = GATE_X + 0.5;
        const centerZ = this.gate.entrance[2] + 0.5;
        if (Math.abs(x - centerX) <= 0.3 && Math.abs(z - centerZ) <= 1.8) stopMovement();
        else steer(centerX, centerZ, false);
    }
}

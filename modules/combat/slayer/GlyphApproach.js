import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { Swift } from '../../../utils/pathfinder/SwiftIntegration';
import { BLOCKED, JUMP, jumpArc, MAX_DROP, scanGround, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { CombatBot } from '../CombatBot';
import { stopMovement, walkToCenter } from './EndMovement';

const STALL_MS = 450;
const safeStep = (point) => CombatBot.terrain.safeStep(point);
const SIDES = [
    { x: 1, z: 0 },
    { x: -1, z: 0 },
    { x: 0, z: 1 },
    { x: 0, z: -1 },
];
const STEPS = [];
for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
        if (x || z) STEPS.push({ x, z, distance: Math.hypot(x, z) });
    }
}

function glyphStride(player, dx, dz, length, drop, jump) {
    if (CombatBot.crossesAvoidPoint({ x: player.getX() + dx * length, y: player.getY(), z: player.getZ() + dz * length })) return BLOCKED;
    const step = stride(player, dx, dz, length, 1.1, jump, safeStep);
    if (step !== BLOCKED || drop <= 1) return step;
    return scanGround({ x: dx, z: dz }, length, safeStep, drop) ? WALK : BLOCKED;
}

export function glyphWalkGoal(beacon) {
    if (!beacon) return null;
    const { x, y, z, deadline } = beacon;
    if (!CombatBot.crossesAvoidPoint({ x: x + 0.5, y: y + 1, z: z + 0.5 }, true)) return beacon;
    // Chasing a beacon inside the return portal would circle it until the fuse expires.
    if (beacon.sideGoal !== undefined) return beacon.sideGoal;
    beacon.sideGoal = null;
    let best = Infinity;
    for (const dir of SIDES) {
        const gx = x + dir.x;
        const gz = z + dir.z;
        for (const ground of [y, y - 1]) {
            const feet = { x: gx + 0.5, y: ground + 1, z: gz + 0.5 };
            if (CombatBot.crossesAvoidPoint(feet, true) || !CombatBot.isRoamPositionSafe(feet) || !Pathfinder.isWalkColumnValid(gx, ground, gz)) continue;
            const cost = CombatBot.getDistanceToPlayer(feet).distance + (CombatBot.crossesAvoidPoint(feet) ? 8 : 0);
            if (cost < best) {
                best = cost;
                beacon.sideGoal = { x: gx, y: ground, z: gz, deadline };
            }
        }
    }
    return beacon.sideGoal;
}

export class GlyphApproach {
    constructor(glyph) {
        this.glyph = glyph;
        this.side = 1;
        this.bypass = null;
        this.path = [];
        this.searching = false;
        this.searchedAt = 0;
        this.lastJump = null;
        this.blocked = false;
        this.step = null;
        this.progress = null;
        this.climb = null;
    }

    stop() {
        if (this.searching) Swift.clear();
        this.searching = false;
        this.path.length = 0;
        this.bypass = null;
    }

    isBlocked(now) {
        // Let move() check the new floor on landing before escalating a jump to Etherwarp.
        return !this.step && (this.blocked || (this.progress && now - this.progress.at >= STALL_MS));
    }

    move(now, rotation, visible) {
        const player = Player.getPlayer();
        const x = Player.getX();
        const z = Player.getZ();
        const targetX = this.glyph.x + 0.5;
        const targetZ = this.glyph.z + 0.5;
        const gap = Math.hypot(targetX - x, targetZ - z);
        const crossesPortal = CombatBot.crossesAvoidPoint({ x: targetX, y: this.glyph.y + 1, z: targetZ });
        if (!player.onGround()) {
            if (this.step) this.step.airborne = true;
            const aim = this.step || this.bypass;
            if (aim ? CombatBot.crossesAvoidPoint({ x: aim.x, y: this.glyph.y + 1, z: aim.z }) : crossesPortal) return stopMovement();
            return walkToCenter(aim?.x ?? targetX, aim?.z ?? targetZ, false, rotation);
        }
        // A slot swap or a cancelled warp can release jump before the game consumes it.
        if (this.step && !this.step.airborne && now - this.lastJump.at < 200 && !CombatBot.crossesAvoidPoint({ ...this.step, y: player.getY() })) {
            return walkToCenter(this.step.x, this.step.z, true, rotation);
        }
        this.step = null;
        const floor = player.getY();
        const rise = this.glyph.y + 1 - floor;
        const progress = this.progress;
        if (!progress || floor > progress.floor + 0.25 || gap < progress.gap - 0.3 || (this.bypass && Math.hypot(x - progress.x, z - progress.z) > 0.6)) {
            this.progress = { x, z, floor, gap, at: now };
        }
        if (this.climb && (now >= this.climb.until || floor > this.climb.floor + 0.25)) this.climb = null;
        if (gap < 0.45 && rise <= player.maxUpStep()) return crossesPortal ? stopMovement() : walkToCenter(targetX, targetZ, false, rotation);

        const dx = gap ? (targetX - x) / gap : 1;
        const dz = gap ? (targetZ - z) / gap : 0;
        // The floor beside a placed beacon can be one block below its top.
        const drop = Math.min(MAX_DROP, Math.max(1, floor - this.glyph.y));
        const last = this.lastJump;
        const retry = !!last && now - last.at < 900 && Math.hypot(x - last.x, z - last.z) < 0.9 && floor < last.y + 0.5;
        // A wall that blocks the eye ray can still be cleared with Jump Boost.
        const detouring = this.searching || this.path.length > 0;
        const lookAhead = !visible || detouring ? 4.8 : 1.6;
        const direct = gap < 0.45 || crossesPortal ? BLOCKED : glyphStride(player, dx, dz, Math.min(gap, lookAhead), drop, true);
        const stalled = now - this.progress.at >= STALL_MS;
        this.blocked = direct === BLOCKED || (direct === JUMP && retry) || (direct === WALK && stalled);
        if (stalled && this.bypass) {
            this.stop();
            this.progress = null;
        }
        if (this.blocked || (detouring && !visible && gap > lookAhead)) {
            this.bypass = this.routeStep(player, drop, now, !retry);
            if (this.bypass) {
                this.climb = null;
                return this.advance(this.bypass.x, this.bypass.z, this.bypass.action, now, rotation);
            }
            // Avoid committing to a jump on the wrong side while the native search finishes.
            if (this.searching && now - this.searchedAt < 100) return stopMovement();
        } else if (detouring || this.bypass) this.stop();

        const climbing = rise > 1 && gap < 3.5;
        if (!this.blocked && !(climbing && this.climb)) return this.advance(targetX, targetZ, direct, now, rotation);
        if (climbing && !crossesPortal) {
            const peak = jumpArc(player, floor).peak;
            const step = this.findStep(player, targetX, targetZ, rise, peak, now);
            if (step) {
                if (step.action !== BLOCKED) return this.advance(step.x, step.z, step.action, now, rotation);
                const sx = step.x - x;
                const sz = step.z - z;
                const alongX = Math.abs(step.x - targetX) > Math.abs(step.z - targetZ);
                const length = Math.abs(alongX ? sx : sz);
                // Line up with the step first if the corner of the beacon blocks a diagonal jump.
                if (length > 0.2 && glyphStride(player, alongX ? Math.sign(sx) : 0, alongX ? 0 : Math.sign(sz), length, drop, false) === WALK) {
                    return walkToCenter(alongX ? step.x : x, alongX ? z : step.z, false, rotation);
                }
                this.side = Math.sign(dx * sz - dz * sx) || this.side;
            } else if (rise > peak && gap >= 0.45 && !World.getWorld().noBlockCollision(player, player.getBoundingBox().move(targetX - x, 0, targetZ - z))) {
                // Circling an isolated pillar cannot gain height. Get close enough to touch the beacon's side.
                if (gap > 1.2 && glyphStride(player, dx, dz, gap - 1.1, drop, false) === WALK) return walkToCenter(targetX, targetZ, false, rotation);
                if (gap <= 1.2) {
                    if (!retry && rise - 1 <= peak && World.getWorld().noBlockCollision(player, player.getBoundingBox().expandTowards(0, peak, 0))) {
                        return this.advance(targetX, targetZ, JUMP, now, rotation);
                    }
                    return stopMovement();
                }
            }
        }

        this.bypass = this.findBypass(player, dx, dz, drop, !retry);
        if (!this.bypass) return stopMovement();
        return this.advance(this.bypass.x, this.bypass.z, this.bypass.action, now, rotation);
    }

    advance(x, z, action, now, rotation) {
        if (action === JUMP) {
            this.step = { x, z };
            this.lastJump = { x: Player.getX(), y: Player.getY(), z: Player.getZ(), at: now };
        }
        return walkToCenter(x, z, action === JUMP, rotation);
    }

    routeStep(player, drop, now, canJump) {
        if (this.searching) {
            if (Swift.isSearching()) return null;
            const path = Swift.getResult()?.path;
            this.path = path ? path.slice(1) : [];
            Swift.clear();
            this.searching = false;
        }
        const x = player.getX();
        const z = player.getZ();
        const floor = player.getY();
        const step = player.maxUpStep();
        // Keep following the bend even when the first stride back towards the beacon looks clear.
        for (let i = Math.min(4, this.path.length - 1); i >= 0; i--) {
            const node = this.path[i];
            const dx = node.x + 0.5 - x;
            const dz = node.z + 0.5 - z;
            const gap = Math.hypot(dx, dz);
            const rise = node.y + 1 - floor;
            if (gap < 0.25 && Math.abs(rise) <= step) break;
            if (gap < 0.1 || rise < -drop || (rise > step && gap > 2.5)) continue;
            if (!safeStep({ x: node.x + 0.5, y: node.y + 1, z: node.z + 0.5 })) continue;
            const action = glyphStride(player, dx / gap, dz / gap, gap, drop, canJump && rise > step);
            if (action === BLOCKED) continue;
            if (i) this.path.splice(0, i);
            return { x: node.x + 0.5, z: node.z + 0.5, action };
        }
        this.path.length = 0;
        if (now - this.searchedAt < STALL_MS || Swift.isSearching() || Pathfinder.isPathing()) return null;
        this.searchedAt = now;
        const start = Pathfinder.getPlayerStart();
        const glyph = this.glyph;
        const goals = [[glyph.x, glyph.y, glyph.z]];
        const reach = Math.floor(jumpArc(player, floor).peak);
        for (const dir of SIDES) {
            const gx = glyph.x + dir.x;
            const gz = glyph.z + dir.z;
            // A beacon on a pillar can be touched from the side even if its top is unreachable.
            for (let y = glyph.y - 1; y >= glyph.y - 1 - reach; y--) {
                if (!Pathfinder.isWalkColumnValid(gx, y, gz)) continue;
                goals.push([gx, y, gz]);
                break;
            }
        }
        Pathfinder.addAvoidPoints(CombatBot.externalTargetOptions.avoidPoints, 3, 1);
        this.searching = Swift.SwiftPath([[start.x, start.y, start.z]], goals, false, 0, 4096);
        return null;
    }

    findStep(player, targetX, targetZ, rise, peak, now) {
        const world = World.getWorld();
        const floor = player.getY();
        const body = player.getBoundingBox().setMaxY(floor + 1.8);
        let best = null;
        // A broad pedestal can put the first usable stair outside the four cells touching the beacon.
        for (const dir of STEPS) {
            const x = targetX + dir.x;
            const z = targetZ + dir.z;
            if (this.climb && (this.climb.x !== x || this.climb.z !== z)) continue;
            const dx = x - player.getX();
            const dz = z - player.getZ();
            const gap = Math.hypot(dx, dz);
            if (gap < 0.2) continue;
            for (let up = 0.5; up < rise && up <= peak; up += 0.5) {
                const feet = body.move(dx, up, dz);
                if (!world.noBlockCollision(player, feet)) continue;
                if (world.noBlockCollision(player, feet.move(0, -0.5, 0)) || !safeStep({ x, y: floor + up, z })) break;
                const action = glyphStride(player, dx / gap, dz / gap, gap, 1, true);
                const cost = gap + dir.distance + (action === BLOCKED ? 5 : 0);
                if (!best || cost < best.cost) best = { x, z, cost, action };
                break;
            }
        }
        if (!best) this.climb = null;
        else if (!this.climb) this.climb = { x: best.x, z: best.z, floor, until: now + 800 };
        return best;
    }

    findBypass(player, dx, dz, drop, canJump) {
        for (const turn of [Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4]) {
            for (const side of [this.side, -this.side]) {
                const x = dx * Math.cos(turn) - side * dz * Math.sin(turn);
                const z = dz * Math.cos(turn) + side * dx * Math.sin(turn);
                const action = glyphStride(player, x, z, 1.25, drop, canJump);
                if (action === BLOCKED) continue;
                this.side = side;
                return { x: player.getX() + x * 1.25, z: player.getZ() + z * 1.25, action };
            }
        }
        for (const dir of SIDES) {
            const action = glyphStride(player, dir.x, dir.z, 1, drop, canJump);
            if (action !== BLOCKED) return { x: player.getX() + dir.x, z: player.getZ() + dir.z, action };
        }
        return null;
    }
}

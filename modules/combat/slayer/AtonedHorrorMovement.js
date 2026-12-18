import { Movement } from '../../../utils/player/Movement';
import { movementDirections, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { CombatBot } from '../CombatBot';

export const THERMO_RADIUS = 9.5;
const EXIT_DISTANCE = THERMO_RADIUS + 0.8;
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const pathFeet = (node) => ({ x: node.x + 0.5, y: node.y + 1, z: node.z + 0.5 });

export class AtonedHorrorMovement {
    constructor(tracker) {
        this.tracker = tracker;
        this.reset();
    }

    reset() {
        this.previous = null;
        this.lastProgress = null;
        this.outside = false;
    }

    dangerAhead(player) {
        const dx = Player.getMotionX();
        const dz = Player.getMotionZ();
        if (Math.hypot(dx, dz) < 0.03) return false;
        const next = { x: player.x + 2 * dx, y: player.y, z: player.z + 2 * dz };
        const center = this.tracker.center;
        return this.tracker.risk(next) > 0 || (center && flat(next, center) < THERMO_RADIUS);
    }

    mode(player, risk) {
        const center = this.tracker.center;
        const distance = center ? flat(player, center) : 0;
        this.outside = !!center && distance >= (this.outside ? THERMO_RADIUS : EXIT_DISTANCE);
        if (center && !this.outside) return 'EVACUATE';
        if (risk || this.dangerAhead(player)) return 'DODGE';
        this.previous = null;
        this.lastProgress = null;
        return center ? 'HOLD' : null;
    }

    chooseStep(player, boss, risk, now) {
        const center = this.tracker.center;
        const distance = center ? flat(player, center) : 0;
        const entity = Player.getPlayer();
        const drop = Math.max(0.8, entity.getY() - player.y + 0.8);
        const evacuating = center && !this.outside;
        if (!this.lastProgress || flat(this.lastProgress, player) >= 0.35) {
            this.lastProgress = { ...player, at: now };
        } else if (now - this.lastProgress.at >= 400) {
            this.lastProgress = null;
            this.previous = null;
            return null;
        }
        let best = null;
        for (const dir of movementDirections()) {
            const clear = (length) => stride(entity, dir.x, dir.z, length, drop, false, (p) => CombatBot.isRoamPositionSafe(p)) === WALK;
            const steps = clear(2.4) ? 6 : clear(1.2) ? 3 : 0;
            if (!steps) continue;
            let peak = 0;
            let exposure = 0;
            let endRisk = risk;
            let end;
            let rejected = false;
            for (let i = 1; i <= steps; i++) {
                end = { x: player.x + dir.x * i * 0.4, y: player.y, z: player.z + dir.z * i * 0.4 };
                const nextRisk = this.tracker.risk(end);
                // The first stride may still be inside a large blast. Once clear, never cut back through it.
                if (
                    Math.floor(nextRisk) > Math.max(evacuating ? 1 : 0, Math.floor(endRisk)) ||
                    (center && flat(end, center) < Math.min(distance, THERMO_RADIUS) - 0.001)
                ) {
                    rejected = true;
                    break;
                }
                peak = Math.max(peak, Math.floor(nextRisk));
                exposure += nextRisk;
                endRisk = nextRisk;
            }
            if (rejected) continue;
            const gain = center ? flat(end, center) - distance : 0;
            if (risk && endRisk >= risk && gain < 0.2) continue;
            if (center && !this.outside && !risk && gain < 0.2) continue;
            const alignment = this.previous ? this.previous.x * dir.x + this.previous.z * dir.z : 0;
            const reach = boss && !center ? Math.min(5, Math.abs(flat(end, boss) - 2.5)) : 0;
            const score = -peak * 100 - endRisk * 18 - (exposure / steps) * 8 + gain * 5 + alignment - reach * 0.4 + (steps === 6 ? 2 : 0);
            if (!best || score > best.score) best = { ...dir, score };
        }
        return best;
    }

    takeStep(dir) {
        this.previous = dir;
        Movement.setKeysForStraightLine(dir.turn, false, false);
        Client.setKey('sprint', Math.abs(dir.turn) <= 45);
    }

    escapeGoals(player, standingAt) {
        const center = this.tracker.center;
        const origin = center || player;
        const radii = center ? [EXIT_DISTANCE + 0.5, EXIT_DISTANCE + 2, EXIT_DISTANCE + 4] : [2, 4, 6, 8];
        const goals = [];
        const seen = new Set();
        for (const radius of radii) {
            for (let i = 0; i < 24; i++) {
                const angle = (i * Math.PI) / 12;
                const x = Math.floor(origin.x + Math.cos(angle) * radius);
                const z = Math.floor(origin.z + Math.sin(angle) * radius);
                const key = x + ',' + z;
                if (seen.has(key)) continue;
                seen.add(key);
                if (center && flat({ x: x + 0.5, z: z + 0.5 }, center) < EXIT_DISTANCE) continue;
                for (const dy of [0, -1, 1, -2, 2]) {
                    const goal = standingAt(x, Math.floor(player.y - 0.01) + dy, z);
                    if (!goal) continue;
                    goals.push(goal);
                    break;
                }
            }
        }
        goals.sort((a, b) => flat(a, player) - flat(b, player));
        return goals;
    }

    checkRoute(player, path, avoid = null) {
        const center = this.tracker.center;
        const distance = center ? flat(player, center) : 0;
        let outside = center && distance >= THERMO_RADIUS;
        let start = 0;
        if (!avoid) {
            let nearest = Infinity;
            for (let i = 0; i < path.length; i++) {
                const p = pathFeet(path[i]);
                const gap = Math.hypot(p.x - player.x, p.y - player.y, p.z - player.z);
                if (gap >= nearest) continue;
                nearest = gap;
                start = i;
            }
        }
        const end = avoid ? path.length : Math.min(start + 4, path.length);
        let previous = this.tracker.risk(player);
        for (let i = start; i < end; i++) {
            const p = pathFeet(path[i]);
            if (i === start && path[i].x === Math.floor(player.x) && path[i].z === Math.floor(player.z) && Math.abs(p.y - player.y) < 1) continue;
            const risk = this.tracker.risk(p);
            const inside = center && flat(p, center) < THERMO_RADIUS;
            const inward = inside && (outside || flat(p, center) < distance - 0.8);
            const limit = center && !outside ? Math.max(1, Math.floor(previous)) : Math.floor(previous);
            if (inward || Math.floor(risk) > limit || !CombatBot.isRoamPositionSafe(p)) {
                if (!avoid) return false;
                avoid.push([p.x, p.y, p.z]);
            }
            if (!inside) outside = true;
            previous = risk;
        }
        return !avoid || (!avoid.length && !previous && (!center || outside));
    }
}

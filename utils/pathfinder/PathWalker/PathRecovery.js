import { chatPathfinder } from '../../Chat';
import PathConfig from '../PathConfig';

class PathRecovery {
    constructor() {
        this.MOVING_THRESHOLD = 0.12;
        this.PROGRESS_THRESHOLD = 3.0;
        this.MOVING_THRESHOLD_SQ = this.MOVING_THRESHOLD * this.MOVING_THRESHOLD;
        this.PROGRESS_THRESHOLD_SQ = this.PROGRESS_THRESHOLD * this.PROGRESS_THRESHOLD;

        this.STUCK_TICKS_JUMP = 10;
        this.STUCK_TICKS_CLOSE_LOOK = 22;
        this.STUCK_TICKS_BACKUP_RECALC = 44;

        this.lastPos = null;
        this.stuckPos = null;
        this.stuckTicks = 0;
        this.currentLevel = 0;
    }

    trackProgress() {
        const player = Player.getPlayer();
        if (!player) return null;

        const pX = Player.getX();
        const pZ = Player.getZ();
        if (!Number.isFinite(pX) || !Number.isFinite(pZ)) {
            this.resetTracking();
            this.lastPos = null;
            return null;
        }

        let distMovedSq = 1.0;
        const lastPos = this.lastPos;
        if (lastPos && Number.isFinite(lastPos.x) && Number.isFinite(lastPos.z)) {
            const dx = pX - lastPos.x;
            const dz = pZ - lastPos.z;
            distMovedSq = dx * dx + dz * dz;
        }

        if (distMovedSq > this.MOVING_THRESHOLD_SQ) {
            this.resetTracking();
            this.lastPos = { x: pX, z: pZ };
            return null;
        }

        if (this.stuckTicks === 0) {
            this.stuckPos = { x: pX, z: pZ };
        }

        if (!player.onGround()) {
            this.lastPos = { x: pX, z: pZ };
            return null;
        }

        this.stuckTicks++;
        this.lastPos = { x: pX, z: pZ };

        if (this.stuckTicks >= this.STUCK_TICKS_BACKUP_RECALC && this.currentLevel < 3) {
            if (PathConfig.PATHFINDING_DEBUG) {
                chatPathfinder('§6Recovery 3/3: Backup and Recalculate');
            }
            this.currentLevel = 3;
            return 'BACKUP_RECALC';
        }

        if (this.stuckTicks >= this.STUCK_TICKS_CLOSE_LOOK && this.currentLevel < 2) {
            if (PathConfig.PATHFINDING_DEBUG) {
                chatPathfinder('§eRecovery 2/3: Reducing lookahead');
            }
            this.currentLevel = 2;
            return 'CLOSE_LOOK';
        }

        if (this.stuckTicks >= this.STUCK_TICKS_JUMP && this.currentLevel < 1) {
            if (PathConfig.PATHFINDING_DEBUG) {
                chatPathfinder('§eRecovery 1/3: Jump');
            }
            this.currentLevel = 1;
            return 'JUMP';
        }

        return null;
    }

    hasMadeProgress() {
        const player = Player.getPlayer();
        if (!player) return false;

        const stuckPos = this.stuckPos;
        if (!stuckPos || !Number.isFinite(stuckPos.x) || !Number.isFinite(stuckPos.z)) return false;

        const pX = Player.getX();
        const pZ = Player.getZ();
        if (!Number.isFinite(pX) || !Number.isFinite(pZ)) return false;

        const dx = pX - stuckPos.x;
        const dz = pZ - stuckPos.z;

        return dx * dx + dz * dz > this.PROGRESS_THRESHOLD_SQ;
    }

    isStallRecoveryActive() {
        return this.currentLevel > 0;
    }

    resetTracking() {
        this.stuckTicks = 0;
        this.currentLevel = 0;
        this.stuckPos = null;
    }

    stop() {
        this.resetTracking();
        this.lastPos = null;
        this.stuckPos = null;
    }
}

class PathNonChangeRecovery {
    constructor() {
        this.PATH_PROGRESS_DELTA = 0.45;
        this.NON_CHANGE_TICKS_RECALC = 35;
        this.FLUID_NODE_RADIUS = 0.45;
        this.FLUID_PROGRESS_DELTA = 0.5;
        this.FLUID_COLLISION_TICKS_RECALC = 28;
        this.FLUID_NON_CHANGE_TICKS_RECALC = 64;
        this.FLUID_EXIT_TICKS = 10;

        this.resetTracking();
    }

    trackFluidProgress(path, nearestIndex, inFluid) {
        const player = Player.getPlayer();
        if (!player) return false;

        const x = Player.getX();
        const y = Player.getY();
        const z = Player.getZ();
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
            this.resetTracking();
            return false;
        }

        // A jump can briefly leave the fluid and touch the lip before falling back in.
        this.fluidExitTicks = !inFluid && player.onGround() ? this.fluidExitTicks + 1 : 0;
        if (this.fluidExitTicks >= this.FLUID_EXIT_TICKS) {
            this.resetTracking();
            return false;
        }

        // Measure progress against fixed nodes, not the moving lookahead or surface bobbing.
        const previous = this.fluidProgress;
        let index = Math.max(nearestIndex, previous?.index ?? -1);
        if (index < 0) return false;

        let node = path[index];
        const next = path[index + 1];
        const dx = x - node.x - 0.5;
        const dz = z - node.z - 0.5;
        const radius = index <= this.preciseUntil ? 0.22 : this.FLUID_NODE_RADIUS;
        // After a drop the nearest point can be behind us. Don't skip a corner when off to its side.
        const passed = next && dx * (next.x - node.x) + dz * (next.z - node.z) > 0 && Math.abs(dx * (next.z - node.z) - dz * (next.x - node.x)) < radius;
        if (next && (Math.hypot(dx, dz) < radius || passed)) {
            index++;
            node = next;
        }

        const distance = Math.hypot(node.x + 0.5 - x, node.z + 0.5 - z);
        if (!previous || index > previous.index || distance < previous.distance - this.FLUID_PROGRESS_DELTA) {
            this.fluidProgress = {
                index,
                distance,
                maxY: y,
                target: { x: node.x + 0.5, y: node.y + 2.62, z: node.z + 0.5 },
            };
        } else if (inFluid && y > previous.maxY + this.FLUID_PROGRESS_DELTA) {
            previous.maxY = y;
        } else {
            if (player.horizontalCollision) this.fluidCollisionTicks++;
            this.nonChangeTicks++;
            if ((this.fluidCollisionTicks >= 8 || this.nonChangeTicks >= 20) && index > this.preciseUntil) {
                this.preciseUntil = index + 2;
                if (PathConfig.PATHFINDING_DEBUG) chatPathfinder('§eFluid recovery: following nearby nodes');
            }
            return this.fluidCollisionTicks >= this.FLUID_COLLISION_TICKS_RECALC || this.nonChangeTicks >= this.FLUID_NON_CHANGE_TICKS_RECALC;
        }

        this.fluidCollisionTicks = 0;
        this.nonChangeTicks = 0;
        return false;
    }

    trackProgress(pathPosition) {
        if (!Player.getPlayer()) return false;
        if (!Number.isFinite(pathPosition)) {
            this.resetTracking();
            return false;
        }

        if (this.bestPathPosition === null || pathPosition > this.bestPathPosition + this.PATH_PROGRESS_DELTA) {
            this.bestPathPosition = pathPosition;
            this.nonChangeTicks = 0;
            return false;
        }

        this.nonChangeTicks++;

        if (this.nonChangeTicks >= this.NON_CHANGE_TICKS_RECALC) {
            if (PathConfig.PATHFINDING_DEBUG) {
                chatPathfinder('§6Recovery (nonchange): Recalculating');
            }
            this.resetTracking();
            return true;
        }

        return false;
    }

    getFluidTarget(rotations) {
        if (!this.fluidProgress) return null;
        const { index, target } = this.fluidProgress;
        return index <= this.preciseUntil ? target : (rotations.getSwimLookahead(target) ?? target);
    }

    resetTracking() {
        this.bestPathPosition = null;
        this.nonChangeTicks = 0;
        this.fluidProgress = null;
        this.preciseUntil = -1;
        this.fluidExitTicks = 0;
        this.fluidCollisionTicks = 0;
    }

    stop() {
        this.resetTracking();
    }
}

export const Recovery = new PathRecovery();
export const NonChangeRecovery = new PathNonChangeRecovery();

import { BP, ClipContext, System, Vec3d, ZombieEntity } from '../../../utils/Constants';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { Aote } from '../../../utils/pathfinder/PathWalker/PathAote';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Rotations } from '../../../utils/player/Rotations';
import { CombatBot } from '../CombatBot';
import { GenericSlayerBoss } from '../../../utils/slayer/GenericSlayerBoss';
import { pauseMelee } from '../../../utils/slayer/VoidgloomItems';
import { AtonedHorrorGear } from './AtonedHorrorGear';
import { AtonedHorrorMovement } from './AtonedHorrorMovement';
import { AtonedHorrorTracker, DANGEROUS_BLOCKS, RECOVERY_MS } from './AtonedHorrorTracker';

const SEARCH_INTERVAL_MS = 250;
const PATH_TIMEOUT_MS = 6000;
const ESCAPE_PATH_TIMEOUT_MS = 1200;
const FAILED_GOAL_RETRY_MS = 5000;
const OUT_OF_REACH_GRACE_MS = 1000;
const DANGEROUS_GROUND_GRACE_MS = 250;
const DANGEROUS_HORIZONTAL_RADIUS = 1;
const ESCAPE_SEARCH_RADIUS = 8;
const playerPosition = () => ({ x: Player.getX(), y: Player.getY(), z: Player.getZ() });

export class AtonedHorrorBoss extends GenericSlayerBoss {
    constructor(config) {
        super({ ...config, boss: 'Atoned Horror', ...(config.survival ? { bossClass: ZombieEntity, bossLabelRange: 1.8, requireOwner: true } : {}) });
        this.controlsWeapon = config.survival;
        this.gear = new AtonedHorrorGear(config);
        this.combatOptions.tickTarget = (target) => this.fightTarget(target);
        this.goal = null;
        this.pathToken = 0;
        this.nextSearchAt = 0;
        this.failedGoals = new Map();
        this.hasSafeGoal = true;
        this.dangerousSince = null;
        this.outOfReachSince = null;
        this.dangerousColumns = new Map();
        this.dangerousColumnsTick = null;
        this.dangerousColumnSafeSince = new Map();
    }

    start(origin) {
        super.start(origin);
        this.status = null;
        if (this.config.survival || this.config.stats) this.tracker = new AtonedHorrorTracker();
        if (this.config.survival) this.movement = new AtonedHorrorMovement(this.tracker);
    }

    tick() {
        return super.tick() && (this.config.survival || this.hasSafeGoal);
    }

    isMeleeStepSafe(point) {
        return super.isMeleeStepSafe(point) && !this.isNearDangerousBlocks(point);
    }

    pause() {
        this.cancelNavigation();
        if (this.movement) {
            this.movement.reset();
            this.tracker.nextScan = 0;
            if (Player.getPlayer() && Aote.originalSlot === -1 && Player.getHeldItemIndex() === this.gear.heldSlot) ensureHeldSlot(this.config.combatSlot);
            pauseMelee();
        }
        this.ground = null;
        this.gear.reset();
        this.nextSearchAt = 0;
        this.dangerousSince = null;
        this.outOfReachSince = null;
        this.dangerousColumns.clear();
        this.dangerousColumnsTick = null;
        super.pause();
    }

    stop() {
        super.stop();
        this.tracker = null;
        this.movement = null;
        this.status = null;
        this.failedGoals.clear();
        this.dangerousColumnSafeSince.clear();
        this.hasSafeGoal = true;
    }

    cancelNavigation() {
        this.pathToken++;
        if (this.goal || Pathfinder.isPathing()) Pathfinder.resetPath();
        this.goal = null;
        Client.stopMovement();
        if (this.movement) Client.setKey('sprint', false);
        Client.setKey('leftclick', false);
        Client.setKey('rightclick', false);
    }

    fightTarget(target) {
        if (!this.tracker) return this.fightLegacy(target);
        const stats = this.config.stats;
        const start = stats && System.nanoTime();
        const now = Date.now();
        const player = playerPosition();
        // Keep checking the landing surface through short knockbacks.
        if (Player.getPlayer().onGround()) this.ground = { y: player.y, at: now };
        else if (this.ground && now - this.ground.at < 1500 && player.y > this.ground.y && player.y - this.ground.y < 5) player.y = this.ground.y;
        let position = CombatBot.getTargetPosition(target);
        this.tracker.update(target, position, player, now);
        const risk = this.tracker.risk(player);
        if (!this.movement) {
            this.fightLegacy(target);
        } else {
            if (this.tracker.ownerMismatch) {
                this.target = null;
                CombatBot.setTarget(null);
                position = null;
                target = null;
            }
            const state = this.move(target, position, player, risk, now);
            CombatBot.setState(state);
            this.status = state;
            if (this.tracker.center) this.status += ' ' + (Math.max(0, this.tracker.deadline - now) / 1000).toFixed(1) + 's';
            this.useWeapon(target, position, state, now);
        }
        if (stats) {
            stats.sample(
                now,
                playerPosition(),
                risk,
                this.tracker.center,
                CombatBot.state,
                this.gear.healthRatio(now),
                this.gear.reason,
                (System.nanoTime() - start) / 1000000
            );
            this.status = (this.movement ? this.status : CombatBot.state) + ' · ' + stats.summary;
        }
        return true;
    }

    useWeapon(target, position, state, now) {
        if (position && !this.goal) CombatBot.trackTarget();
        const pathOwnsSlot = this.goal && (!Pathfinder.validatedPathResult || CombatBot.getDistanceToPlayer(this.goal).distance > 15);
        if (Aote.originalSlot !== -1 || pathOwnsSlot) {
            this.gear.pending = null;
            this.gear.reason = '';
            if (Aote.originalSlot === -1) ensureHeldSlot(this.config.combatSlot);
            pauseMelee();
            return;
        }
        if (this.gear.heal(now)) return;
        this.gear.heldSlot = -1;
        if (
            !ensureHeldSlot(this.config.combatSlot) ||
            !position ||
            this.tracker.center ||
            this.goal ||
            state === 'BLOCKED' ||
            !Player.getPlayer().isWithinEntityInteractionRange(target.toMC(), 0)
        ) {
            pauseMelee();
            return;
        }
        CombatBot.tryAttack(CombatBot.getDistanceToPlayer(position).distance);
    }

    keepPath(player, mode, target, now) {
        const goal = this.goal;
        if (!Pathfinder.isPathing() || !this.isSafePosition(goal)) return false;
        if (goal.escape) {
            if (goal.mode !== mode || goal.center !== this.tracker.center) return false;
        } else {
            if (mode || !target) return false;
            if (this.canAttackFrom(goal, target)) goal.outOfReachSince = null;
            else goal.outOfReachSince ??= now;
            if (goal.outOfReachSince && now - goal.outOfReachSince >= OUT_OF_REACH_GRACE_MS) return false;
        }
        if (now - this.pathStartedAt >= (goal.escape ? ESCAPE_PATH_TIMEOUT_MS : PATH_TIMEOUT_MS)) {
            this.failedGoals.set(goal.key, now + FAILED_GOAL_RETRY_MS);
            return false;
        }
        const path = Pathfinder.validatedPathResult?.path;
        return !path || this.movement.checkRoute(player, path);
    }

    move(target, position, player, risk, now) {
        const mode = this.movement.mode(player, risk);
        const escape = mode === 'EVACUATE' || mode === 'DODGE';
        const inReach = !mode && position && this.canAttackFrom(player, target);
        if (inReach || !position) this.outOfReachSince = null;
        else this.outOfReachSince ??= now;

        if (this.goal && (inReach || !this.keepPath(player, mode, target, now))) {
            this.cancelNavigation();
            this.nextSearchAt = 0;
        }
        if (escape) {
            this.meleeMovement?.reset();
            if (this.goal && Pathfinder.validatedPathResult) return 'RETRY_ESCAPE';
            const step = this.movement.chooseStep(player, position, risk, now);
            if (step) {
                if (this.goal) this.cancelNavigation();
                this.movement.takeStep(step);
                return mode;
            }
            if (this.goal) return 'RETRY_ESCAPE';
            this.cancelNavigation();
            if (now < this.nextSearchAt || !Player.getPlayer().onGround()) return 'BLOCKED';
            this.nextSearchAt = now + SEARCH_INTERVAL_MS;
            const goals = this.movement.escapeGoals(player, (x, y, z) => {
                const key = [x, y, z].join(',');
                if (now < (this.failedGoals.get(key) || 0)) return null;
                const point = this.getStandingPosition(x, y, z);
                if (!point || !this.isSafePosition(point)) return null;
                return { ...point, key, mode, center: this.tracker.center, escape: true };
            });
            if (!goals.length) return 'BLOCKED';
            this.startPath(goals, [], now);
            return 'RETRY_ESCAPE';
        }
        if (mode === 'HOLD' || !position) {
            this.cancelNavigation();
            return mode || 'SEARCHING';
        }
        if (this.goal) return 'PATHING';
        if (inReach && this.meleeMovement && this.meleeMovement.move(target, position, CombatBot.getDistanceToPlayer(position))) return 'FIGHTING';
        this.cancelNavigation();
        if (inReach || now - this.outOfReachSince < OUT_OF_REACH_GRACE_MS) return 'FIGHTING';
        if (now < this.nextSearchAt) return 'BLOCKED';
        this.nextSearchAt = now + SEARCH_INTERVAL_MS;
        const { goals, avoidPoints } = this.findSafeGoals(target, position);
        if (!goals.length) return 'BLOCKED';
        this.startPath(goals, avoidPoints, now);
        return 'PATHING';
    }

    fightLegacy(target) {
        const position = CombatBot.getTargetPosition(target);
        if (!position) {
            this.cancelNavigation();
            this.dangerousSince = null;
            this.outOfReachSince = null;
            return;
        }
        const now = Date.now();
        CombatBot.trackTarget();
        if (Aote.originalSlot === -1 && now >= CombatBot.nextAttackAt) CombatBot.clickMouse(now);

        const player = playerPosition();
        const dangerous = this.isNearDangerousBlocks();
        const canAttack = this.canAttackFrom(player, target);
        this.dangerousSince = dangerous ? (this.dangerousSince ?? now) : null;
        this.outOfReachSince = canAttack ? null : (this.outOfReachSince ?? now);
        const leaveDanger = dangerous && now - this.dangerousSince >= DANGEROUS_GROUND_GRACE_MS;
        if (this.meleeMovement && !this.goal && !dangerous && CombatBot.canSeeTarget(target)) {
            if (this.meleeMovement.move(target, position, CombatBot.getDistanceToPlayer(position))) {
                this.hasSafeGoal = true;
                CombatBot.setState('FIGHTING');
                return;
            }
        }
        const holdPosition = !this.goal && !leaveDanger && (dangerous || canAttack || now - this.outOfReachSince < OUT_OF_REACH_GRACE_MS);
        const reachedFightPosition = Player.getPlayer().onGround() && this.isSafePosition(player) && (canAttack || this.goal?.escape);
        if (holdPosition || reachedFightPosition) {
            this.cancelNavigation();
            this.hasSafeGoal = true;
            CombatBot.setState('FIGHTING');
            return;
        }

        if (this.goal) {
            const safe = this.isSafePosition(this.goal);
            this.goal.outOfReachSince = this.goal.escape || this.canAttackFrom(this.goal, target) ? null : (this.goal.outOfReachSince ?? now);
            const bossMovedAway = this.goal.outOfReachSince !== null && now - this.goal.outOfReachSince >= OUT_OF_REACH_GRACE_MS;
            if (safe && !bossMovedAway && Pathfinder.isPathing() && now - this.pathStartedAt < PATH_TIMEOUT_MS) return;
            if (safe && !bossMovedAway) this.failedGoals.set(this.goal.key, now + FAILED_GOAL_RETRY_MS);
            this.cancelNavigation();
        }
        if (now < this.nextSearchAt) return;
        this.nextSearchAt = now + SEARCH_INTERVAL_MS;
        let { goals, avoidPoints } = this.findSafeGoals(target, position);
        if (dangerous && !goals.length) ({ goals, avoidPoints } = this.findSafeGoals(target, player, true));
        this.hasSafeGoal = goals.length > 0;
        if (!this.hasSafeGoal) {
            CombatBot.setState('WAITING_FOR_SAFE_GROUND');
            Client.stopMovement();
            return;
        }

        this.startPath([goals[0]], avoidPoints, now);
    }

    startPath(goals, avoidPoints, now) {
        this.goal = goals[0];
        this.pathStartedAt = now;
        const token = ++this.pathToken;
        CombatBot.setState('PATHING');
        Pathfinder.findPath(
            goals.map((goal) => [goal.x, goal.groundY, goal.z]),
            (success) => {
                if (token !== this.pathToken) return;
                this.hasSafeGoal = success && this.isSafePosition(playerPosition());
                if (!this.hasSafeGoal) this.failedGoals.set(this.goal.key, Date.now() + FAILED_GOAL_RETRY_MS);
                else this.outOfReachSince = null;
                this.goal = null;
                this.nextSearchAt = Date.now() + SEARCH_INTERVAL_MS;
            },
            {
                allowWarpStarts: false,
                walkArrivalRadius: 0.2,
                pitchJitter: () => CombatBot.pathPitchJitter,
                avoidPoints,
                avoidRadius: 1,
                pathValidator: (path) => {
                    if (token !== this.pathToken || !this.validatePath(path)) return false;
                    if (goals.length > 1) {
                        const end = path[path.length - 1];
                        const selected = goals.find((g) => Math.floor(g.x) === end.x && Math.floor(g.z) === end.z && g.groundY === end.y);
                        if (!selected) return false;
                        this.goal = selected;
                    }
                    return true;
                },
                silent: true,
            }
        );
    }

    findSafeGoals(target, position, escape = false) {
        const goals = [];
        const avoidPoints = [];
        const now = Date.now();
        for (const [key, expiry] of this.failedGoals) {
            if (now >= expiry) this.failedGoals.delete(key);
        }
        const radius = escape ? ESCAPE_SEARCH_RADIUS : Math.ceil(Math.min(CombatBot.attackRange, Player.getPlayer().entityInteractionRange())) + 1;
        for (let x = Math.floor(position.x) - radius; x <= Math.floor(position.x) + radius; x++) {
            for (let z = Math.floor(position.z) - radius; z <= Math.floor(position.z) + radius; z++) {
                const dangerous = !this.movement && this.isDangerousColumn(x, z);
                for (let y = Math.floor(position.y) - 3; y <= Math.floor(position.y) + 2; y++) {
                    if (dangerous || (this.movement && this.tracker.risk({ x: x + 0.5, y: y + 1, z: z + 0.5 }))) {
                        avoidPoints.push([x, y + 1, z]);
                        continue;
                    }
                    const key = `${x},${y},${z}`;
                    if (this.failedGoals.has(key)) continue;
                    const goal = this.getStandingPosition(x, y, z);
                    if (!goal || (!escape && !this.canAttackFrom(goal, target)) || !this.isSafePosition(goal)) continue;
                    goals.push({ ...goal, key, escape });
                }
            }
        }
        goals.sort((first, second) => CombatBot.getDistanceToPlayer(first).distance - CombatBot.getDistanceToPlayer(second).distance);
        return { goals, avoidPoints };
    }

    getStandingPosition(x, y, z) {
        const world = World.getWorld();
        const blockPos = new BP(x, y, z);
        if (!world.hasChunkAt(blockPos)) return null;
        const radius = Player.getPlayer().getBbWidth() / 2;
        let top = 0;
        for (const box of world.getBlockState(blockPos).getCollisionShape(world, blockPos).toAabbs()) {
            if (box.minX > 0.5 - radius || box.maxX < 0.5 + radius || box.minZ > 0.5 - radius || box.maxZ < 0.5 + radius) continue;
            top = Math.max(top, box.maxY);
        }
        return top > 0 ? { x: x + 0.5, y: y + top, z: z + 0.5, groundY: y } : null;
    }

    isDangerousColumn(x, z) {
        const tick = World.getTime();
        if (this.dangerousColumnsTick !== tick) {
            this.dangerousColumns.clear();
            this.dangerousColumnsTick = tick;
        }
        const key = `${x},${z}`;
        if (!this.dangerousColumns.has(key)) {
            const world = World.getWorld();
            const blocks = World.getBlocksInBox(
                x - DANGEROUS_HORIZONTAL_RADIUS,
                world.getMinY(),
                z - DANGEROUS_HORIZONTAL_RADIUS,
                x + DANGEROUS_HORIZONTAL_RADIUS,
                world.getMaxY(),
                z + DANGEROUS_HORIZONTAL_RADIUS,
                DANGEROUS_BLOCKS
            );
            const activeColumns = new Set();
            for (const block of blocks) activeColumns.add(`${block.x},${block.z}`);
            const now = Date.now();
            let dangerous = false;
            for (let blockX = x - DANGEROUS_HORIZONTAL_RADIUS; blockX <= x + DANGEROUS_HORIZONTAL_RADIUS; blockX++) {
                for (let blockZ = z - DANGEROUS_HORIZONTAL_RADIUS; blockZ <= z + DANGEROUS_HORIZONTAL_RADIUS; blockZ++) {
                    const blockKey = `${blockX},${blockZ}`;
                    if (activeColumns.has(blockKey)) {
                        this.dangerousColumnSafeSince.set(blockKey, null);
                    } else if (this.dangerousColumnSafeSince.has(blockKey)) {
                        const safeSince = this.dangerousColumnSafeSince.get(blockKey) ?? now;
                        if (now - safeSince >= RECOVERY_MS) this.dangerousColumnSafeSince.delete(blockKey);
                        else this.dangerousColumnSafeSince.set(blockKey, safeSince);
                    }
                    if (this.dangerousColumnSafeSince.has(blockKey)) dangerous = true;
                }
            }
            this.dangerousColumns.set(key, dangerous);
        }
        return this.dangerousColumns.get(key);
    }

    isNearDangerousBlocks(position = playerPosition()) {
        if (this.movement) return this.tracker.risk(position) > 0;
        const player = Player.getPlayer();
        const body = player.getBoundingBox().move(position.x - player.getX(), 0, position.z - player.getZ());
        for (let x = Math.floor(body.minX + 0.001); x <= Math.floor(body.maxX - 0.001); x++) {
            for (let z = Math.floor(body.minZ + 0.001); z <= Math.floor(body.maxZ - 0.001); z++) {
                if (this.isDangerousColumn(x, z)) return true;
            }
        }
        return false;
    }

    validatePath(path) {
        if (!path?.length) return false;
        const avoidPoints = [];
        if (this.movement) {
            const safe = this.movement.checkRoute(playerPosition(), path, avoidPoints);
            if (avoidPoints.length) Pathfinder.addAvoidPoints(avoidPoints, 1);
            return safe;
        }
        // Allow escape from an unsafe starting area, but never re-enter danger after reaching safe ground.
        let reachedSafeGround = !this.isNearDangerousBlocks();
        for (const point of path) {
            if (this.isNearDangerousBlocks({ x: point.x + 0.5, z: point.z + 0.5 })) {
                if (reachedSafeGround) avoidPoints.push([point.x, point.y + 1, point.z]);
            } else {
                reachedSafeGround = true;
            }
        }
        if (avoidPoints.length) Pathfinder.addAvoidPoints(avoidPoints, 1);
        return reachedSafeGround && avoidPoints.length === 0;
    }

    isSafePosition(position) {
        if (this.movement && !CombatBot.isRoamPositionSafe(position)) return false;
        if (this.config.boundaryCheck && !this.config.boundaryCheck(position.x, position.y, position.z)) return false;
        if (this.isNearDangerousBlocks(position)) return false;
        const player = Player.getPlayer();
        const world = World.getWorld();
        const body = player.getBoundingBox().move(position.x - player.getX(), position.y - player.getY(), position.z - player.getZ());
        if (!world.noCollision(player, body)) return false;

        const groundY = Math.floor(position.y - 0.01);
        let supported = false;
        for (let x = Math.floor(body.minX + 0.001); x <= Math.floor(body.maxX - 0.001); x++) {
            for (let z = Math.floor(body.minZ + 0.001); z <= Math.floor(body.maxZ - 0.001); z++) {
                const blockPos = new BP(x, groundY, z);
                if (!world.hasChunkAt(blockPos)) return false;
                for (const box of world.getBlockState(blockPos).getCollisionShape(world, blockPos).toAabbs()) {
                    if (x + box.maxX <= body.minX || x + box.minX >= body.maxX || z + box.maxZ <= body.minZ || z + box.minZ >= body.maxZ) continue;
                    if (Math.abs(groundY + box.maxY - position.y) < 0.05) supported = true;
                }
            }
        }
        return supported;
    }

    canAttackFrom(position, target) {
        const player = Player.getPlayer();
        const point = Rotations.getAimPoint(target);
        const targetPosition = CombatBot.getTargetPosition(target);
        if (!point || !targetPosition || CombatBot.getDistanceBetween(position, targetPosition).distance > CombatBot.attackRange) return false;
        const eye = new Vec3d(position.x, position.y + player.getEyeHeight(), position.z);
        const aim = new Vec3d(point.x, point.y, point.z);
        if (eye.distanceTo(aim) > Math.min(CombatBot.attackRange, player.entityInteractionRange()) - 0.15) return false;
        const hit = World.getWorld().clip(new ClipContext(eye, aim, ClipContext.Block.COLLIDER, ClipContext.Fluid.NONE, player));
        return !!hit && String(hit.getType()) === 'MISS';
    }
}

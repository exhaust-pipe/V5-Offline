import { ensureHeldSlot } from '../player/Actions';
import { CombatBot } from '../../modules/combat/CombatBot';
import Pathfinder from '../pathfinder/PathFinder';
import { Aote } from '../pathfinder/PathWalker/PathAote';
import { Raytrace } from '../Raytrace';
import { sameEntityInstance } from '../Utils';
import { SlayerGear } from './SlayerGear';
import { MeleeMovement } from './SlayerMovement';
import { setSneak, SlayerTerrain } from './SlayerTerrain';

export const OUT_OF_REACH_GRACE_MS = 1000;
const PATH_RETRY_MS = 750;
const HEALTH = /(?:^|\s)(\d[\d,.]*)([mk]?)(?:\s*\/\s*[\d,.]+[mk]?)?\s*(?:[❤\uE000\uE010]|$)/i;

export function readSlayerHealth(text) {
    const match = text.match(HEALTH);
    if (!match) return null;
    const scale = { m: 1000000, k: 1000 }[match[2].toLowerCase()] || 1;
    const hp = Number(match[1].replace(/,/g, '')) * scale;
    return Number.isFinite(hp) ? hp : null;
}

export function slayerOwner(label) {
    const match = label.match(/^\s*(?:spawned\s+by:\s*(?:\[[^\]\r\n]+\]\s*)?(\w{1,16})|(\w{1,16})['’]s?\s+slayer\s+boss)\s*$/im);
    return match ? (match[1] || match[2]).toLowerCase() : null;
}

export class GenericSlayerBoss {
    constructor(config) {
        this.config = config;
        const Gear = config.gearClass || SlayerGear;
        this.gear = new Gear(config);
        this.target = null;
        this.origin = null;
        this.terrain = new SlayerTerrain((point) => this.isMeleeStepSafe(point));
        if (config.extraMovement) this.meleeMovement = new MeleeMovement(config, (point) => this.isSpacingStepSafe(point));
        this.combatOptions = {
            owner: config.owner,
            rotation: config.bossRotation,
            retargetAngle: 60,
            roam: false,
            allowWarpStarts: false,
            boundaryCheck: config.boundaryCheck,
            avoidPoints: config.avoidPoints,
            travelClicks: false,
            rightClickChance: 0,
            blacklistOnPathFailure: false,
            useInteractionRange: true,
            checkAim: (target, reach) => this.checkAim(target, reach),
            onPathFailure: () => (this.terrain.retryPathAt = Date.now() + PATH_RETRY_MS),
            tickTarget: (target) => {
                const handled = this.fightTarget(target);
                if (!target || !this.target) this.aim = null;
                return handled;
            },
            moveInMelee: (target, position, distance) => {
                if (!this.moveOnTerrain(target, position, true, distance)) this.terrain.hold();
                return true;
            },
        };
    }

    fightTarget(target) {
        const position = CombatBot.getTargetPosition(target);
        if (!position) {
            this.gear.pending = null;
            if (Aote.originalSlot === -1) ensureHeldSlot(this.config.combatSlot);
            return true;
        }
        return this.fightMelee(target, position, CombatBot.getDistanceToPlayer(position), Date.now());
    }

    prepareWeapon(distance, now) {
        if (Pathfinder.isPathing()) {
            this.gear.pending = null;
            if (Aote.originalSlot !== -1) return false;
        } else if (this.gear.support(now, distance, this.tracker)) {
            this.terrain.hold();
            CombatBot.trackTarget();
            return false;
        }
        return ensureHeldSlot(this.config.combatSlot);
    }

    defend(now, distance) {
        if (!this.gear.support(now, distance, this.tracker, true)) ensureHeldSlot(this.config.combatSlot);
        return true;
    }

    get meleeGoalRange() {
        return Math.min(CombatBot.attackRange, CombatBot.getMeleeReach(true));
    }

    readAim(target, reach) {
        return { allowed: Raytrace.isLookingAtEntity(target, reach, true) };
    }

    checkAim(target, reach) {
        const now = this.scanAt;
        const aim = this.aim;
        if (aim && aim.reach === reach && (now < aim.until || now === aim.checkedAt) && sameEntityInstance(aim.target, target)) return aim.allowed;

        const result = this.readAim(target, reach);
        const until = result.allowed ? now + this.config.clickDelay() : 0;
        this.aim = { ...result, target, reach, checkedAt: now, until };
        return result.allowed;
    }

    meleeHit(target, from = null) {
        if (from) return this.terrain.hit(target, this.meleeGoalRange - 0.15, this.terrain.eye(false, from));
        const reach = CombatBot.getMeleeReach();
        const current = this.terrain.hit(target, reach, Player.getPlayer().getEyePosition(), () => CombatBot.isAimedAt(target, reach));
        if (!this.config.sneak) return current;
        const crouching = Player.isSneaking();
        const crouched = crouching ? current : this.terrain.hit(target, reach, this.terrain.eye(true));
        if (crouched) return { ...(current || crouched), sneak: true };
        return crouching ? this.terrain.hit(target, reach, this.terrain.eye(false)) : current;
    }

    trackForAttack(target, hit) {
        CombatBot.trackTarget(hit);
        return !!hit && !hit.aim;
    }

    waitAfterRetreat(target, hit, now) {
        const retreat = this.meleeMovement?.retreat;
        if (!retreat) return false;
        if (hit) {
            // Momentum can carry us beyond reach after the spacing keys have been released.
            if (retreat.outOfReachSince === null && Player.getMotionX() * retreat.x + Player.getMotionZ() * retreat.z > 0) return false;
        } else if (CombatBot.getMeleeGap(target) > 0) {
            retreat.outOfReachSince ??= now;
            if (now - retreat.outOfReachSince < OUT_OF_REACH_GRACE_MS) return true;
        }
        this.meleeMovement.retreat = null;
        return false;
    }

    swingDuringRetreat(now) {
        if (now >= CombatBot.nextAttackAt) CombatBot.clickMouse(now, 0);
    }

    fightMelee(target, position, distance, now) {
        const detour = CombatBot.needsDetour(position, distance);
        const sneak = this.config.sneak;
        const hit = !detour && this.meleeHit(target);
        if (this.waitAfterRetreat(target, hit, now)) {
            if (Pathfinder.isPathing() || CombatBot.mobExit) CombatBot.cancelPath();
            this.terrain.hold();
            CombatBot.setState('FIGHTING');
            CombatBot.trackTarget();
            if (Aote.originalSlot === -1 && this.prepareWeapon(distance.distance, now)) this.swingDuringRetreat(now);
            return true;
        }
        const canWalk = !hit && !detour && CombatBot.canWalkIntoReach(position, distance);
        if (Pathfinder.isPathing() || CombatBot.mobExit) {
            if (Aote.originalSlot !== -1 || (!hit && !canWalk)) {
                if (sneak) setSneak(false);
                this.gear.pending = null;
                return Aote.originalSlot === -1 && !ensureHeldSlot(this.config.combatSlot);
            }
            CombatBot.cancelPath();
        }
        if (!this.prepareWeapon(distance.distance, now)) {
            if (sneak) setSneak(true);
            return true;
        }
        if (hit) {
            this.terrain.retryPathAt = 0;
            if (sneak) setSneak(!!hit.sneak);
            if (this.trackForAttack(target, hit)) CombatBot.engage(position, distance, hit);
            else this.terrain.hold();
            return true;
        }

        CombatBot.trackTarget();
        const recovering = now < this.terrain.retryPathAt;
        const direct = canWalk || (!detour && !CombatBot.needsPath(distance));
        const slide = direct && !canWalk && !recovering && distance.distance <= CombatBot.attackRange + 0.35;
        if (!detour && this.moveOnTerrain(target, position, false, distance, slide)) {
            if (slide) CombatBot.setState('FIGHTING');
            return true;
        }
        if (recovering || direct) {
            CombatBot.setState('FIGHTING');
            const gap = recovering ? undefined : CombatBot.getMeleeGap(target);
            if (this.terrain.approach(position, sneak, recovering, gap) || recovering) return true;
        }
        if (sneak) setSneak(false);
        this.terrain.hold();
        CombatBot.startPath(position, direct);
        return true;
    }

    moveOnTerrain(target, position, canHit, distance = CombatBot.getDistanceToPlayer(position), slide = false) {
        if (this.terrain.stepOffPane(position)) {
            if (this.config.sneak) setSneak(false);
            return true;
        }
        if (canHit) return !!this.meleeMovement && this.meleeMovement.move(target, position, distance);
        if (!this.terrain.stepIntoView(target, this.config.sneak, CombatBot.getMeleeReach(), { slide })) return false;
        if (this.config.sneak) setSneak(true);
        return true;
    }

    isMeleeStepSafe(point) {
        return CombatBot.isRoamPositionSafe(point) && !CombatBot.crossesAvoidPoint(point);
    }

    isSpacingStepSafe(point) {
        return this.isMeleeStepSafe(point) && (!this.config.sneak || !this.target || this.terrain.canSeeWhileSneaking(this.target.toMC(), point));
    }

    start(origin) {
        this.target = null;
        this.pendingOwner = null;
        this.origin = origin;
    }

    tick() {
        this.scanAt = Date.now();
        const previous = this.target;
        const targets = this.getTargets();
        if (!sameEntityInstance(this.target, previous)) {
            this.aim = null;
            this.terrain.reset();
            this.meleeMovement?.reset();
        }
        if (this.meleeMovement && this.meleeMovement.target) {
            const position = CombatBot.getTargetPosition(this.target);
            this.meleeMovement.observe(this.target, position ? CombatBot.getDistanceToPlayer(position).distance : Infinity);
        }
        return CombatBot.fightExternalTargets(targets, this.combatOptions);
    }

    pause() {
        this.aim = null;
        this.terrain.reset();
        this.gear.pending = null;
        this.meleeMovement?.reset();
        if (CombatBot.failsafeRun?.parent?.module === this.config.owner) CombatBot.toggle(false, true);
    }

    stop() {
        this.pause();
        this.target = null;
        this.pendingOwner = null;
        this.origin = null;
    }

    getTargets() {
        if (this.target) {
            if (CombatBot.isCombatTargetCandidate(this.target, true)) return [this.target];
            this.target = null;
        }
        const previousOwner = this.pendingOwner;
        this.pendingOwner = null;
        const entities = World.getAllEntities();
        // Match both label rows against the same bodies, even if a neighbour's boss label has not arrived yet.
        const { bossLabelDistanceSq } = this.config;
        const nametagMobs = bossLabelDistanceSq ? CombatBot.nametagCandidates(entities, this.config.bossClass) : null;
        let bosses = CombatBot.findMob({
            nametagMobs,
            names: this.config.bossNames || [this.config.boss],
            entities,
            entityClass: this.config.bossClass,
            labelCheck: this.config.bossLabelCheck,
            labelRange: this.config.bossLabelRange,
            labelDistanceSq: bossLabelDistanceSq,
            allowInvisible: true,
            checkVisibility: false,
        });
        if (!bosses.length) return [];
        const otherBosses = new Set();
        const player = Player.getName().toLowerCase();
        for (const entity of entities) {
            const owner = slayerOwner(CombatBot.getCleanEntityName(entity));
            if (!owner) continue;
            const boss = CombatBot.resolveNametagTarget(entity, nametagMobs ?? bosses, this.config.requireOwner ? 2.4 : 1, bossLabelDistanceSq);
            if (!boss || (nametagMobs && !bosses.includes(boss))) continue;
            if (owner === player) this.target = boss;
            else otherBosses.add(CombatBot.getTargetUuid(boss));
        }
        if (this.target && otherBosses.has(CombatBot.getTargetUuid(this.target))) this.target = null;
        // The body and its labels can arrive on different ticks in crowded spawns.
        if (this.target && this.config.requireOwner && !CombatBot.sameTarget(this.target, previousOwner)) {
            this.pendingOwner = this.target;
            this.target = null;
        }
        if (!this.target && !this.config.requireOwner) {
            bosses = bosses.filter(
                (boss) =>
                    !otherBosses.has(CombatBot.getTargetUuid(boss)) &&
                    CombatBot.getDistanceBetween(CombatBot.getTargetPosition(boss), this.origin).distance < 64
            );
            bosses.sort(
                (first, second) =>
                    CombatBot.getDistanceBetween(CombatBot.getTargetPosition(first), this.origin).distance -
                    CombatBot.getDistanceBetween(CombatBot.getTargetPosition(second), this.origin).distance
            );
            this.target = bosses[0] || null;
        }
        return this.target ? [this.target] : [];
    }
}

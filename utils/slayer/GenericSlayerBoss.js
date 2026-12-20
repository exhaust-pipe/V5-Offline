import { CombatBot } from '../../modules/combat/CombatBot';
import { MeleeMovement } from './SlayerMovement';

export function slayerOwner(label) {
    const match = label.match(/^\s*(?:spawned\s+by:\s*(?:\[[^\]\r\n]+\]\s*)?(\w{1,16})|(\w{1,16})['’]s\s+slayer\s+boss)\s*$/im);
    return match ? (match[1] || match[2]).toLowerCase() : null;
}

export class GenericSlayerBoss {
    constructor(config) {
        this.config = config;
        this.target = null;
        this.origin = null;
        this.combatOptions = {
            rotation: config.bossRotation,
            roam: false,
            allowWarpStarts: false,
            boundaryCheck: config.boundaryCheck,
            avoidPoints: config.avoidPoints,
            travelClicks: false,
            rightClickChance: 0,
            blacklistOnPathFailure: false,
        };
        if (config.extraMovement) {
            this.meleeMovement = new MeleeMovement(config, (point) => this.isMeleeStepSafe(point));
            this.combatOptions.moveInMelee = (target, position, distance) => this.meleeMovement.move(target, position, distance);
        }
    }

    isMeleeStepSafe(point) {
        return CombatBot.isRoamPositionSafe(point);
    }

    start(origin) {
        this.target = null;
        this.pendingOwner = null;
        this.origin = origin;
    }

    tick() {
        const targets = this.getTargets();
        if (this.meleeMovement && this.meleeMovement.target) {
            const position = CombatBot.getTargetPosition(this.target);
            this.meleeMovement.observe(this.target, position ? CombatBot.getDistanceToPlayer(position).distance : Infinity);
        }
        return CombatBot.fightExternalTargets(targets, this.combatOptions);
    }

    pause() {
        this.meleeMovement?.reset();
        CombatBot.toggle(false, true);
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
        let bosses = CombatBot.findMob({
            names: this.config.bossNames || [this.config.boss],
            entities,
            entityClass: this.config.bossClass,
            labelCheck: this.config.bossLabelCheck,
            labelRange: this.config.bossLabelRange,
            allowInvisible: true,
            checkVisibility: false,
        });
        if (!bosses.length) return [];
        const otherBosses = new Set();
        const player = Player.getName().toLowerCase();
        for (const entity of entities) {
            const owner = slayerOwner(CombatBot.getCleanEntityName(entity));
            if (!owner) continue;
            const boss = CombatBot.resolveNametagTarget(entity, bosses, this.config.requireOwner ? 2.4 : 1);
            if (!boss) continue;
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

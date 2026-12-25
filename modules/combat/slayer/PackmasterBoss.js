import { Vec3d, WolfEntity } from '../../../utils/Constants';
import { Rotations } from '../../../utils/player/Rotations';
import { Raytrace } from '../../../utils/Raytrace';
import { GenericSlayerBoss, readSlayerHealth, slayerOwner } from '../../../utils/slayer/GenericSlayerBoss';
import { pauseMelee } from '../../../utils/slayer/SlayerItems';
import { CombatBot } from '../CombatBot';
import { PackmasterTracker } from './PackmasterTracker';

const DEMATERIALIZATION_HP = 40000000;
const POLTERAGE_HP = 20000000;
const ownerOf = (state) => (state?.owner ? slayerOwner(CombatBot.getCleanEntityName(state.owner)) : null);

function grounded(boss) {
    const feet = boss.getBoundingBox().move(0, -0.1, 0).deflate(0.05, 0, 0.05).setMaxY(boss.getY());
    return !World.getWorld().noBlockCollision(boss, feet);
}

function pointAroundSoul(boss) {
    // Offset across the player's view so a nearby point doesn't line up behind the wolf.
    const center = boss.getBoundingBox().getCenter();
    const view = center.subtract(Player.getPlayer().getEyePosition()).normalize();
    const yaw = Math.atan2(view.z(), view.x());
    const side = new Vec3d(-Math.sin(yaw), 0, Math.cos(yaw));
    const up = side.cross(view);
    const angle = Math.random() * Math.PI * 2;
    const radius = 1.25 + Math.random();
    return center.add(side.scale(Math.cos(angle) * radius)).add(up.scale(Math.sin(angle) * radius));
}

export class PackmasterBoss extends GenericSlayerBoss {
    constructor(config) {
        super({ ...config, boss: 'Packmaster Soul' });
        this.tracker = new PackmasterTracker();
        this.combatOptions.requireCrosshairTarget = true;
    }

    stop() {
        this.endWindup();
        this.blockedBy = null;
        super.stop();
        this.tracker.reset();
        this.soul = null;
        this.status = null;
    }

    tick() {
        // A windup or reaction delay is still a tracked fight.
        return super.tick() || (!!this.soul && !this.target);
    }

    ownedSoul(now) {
        const player = Player.getName().toLowerCase();
        let previous = null;
        let possessed = null;
        for (const state of this.tracker.bosses.values()) {
            const owner = ownerOf(state);
            if (owner === player) return state;
            if (owner) continue;
            if (state === this.soul) previous = state;
            if (state.lastOverlap === now && ownerOf(this.tracker.summons.get(state.riddenId)) === player) possessed = state;
        }
        return previous || possessed;
    }

    getTargets() {
        const now = Date.now();
        this.tracker.scan(World.getWorld(), Player.getPlayer(), now);
        const soul = this.ownedSoul(now);
        if (this.soul !== soul) {
            this.endWindup();
            this.soul = soul;
            this.hp = null;
            this.anchor = null;
            this.attackAt = 0;
        }
        const wolf = soul && this.selectWolf(soul, now);
        if (!soul) this.status = 'Finding your Packmaster Soul';
        if (!CombatBot.sameTarget(this.target, wolf)) {
            pauseMelee();
            this.blockedBy = null;
            this.target = wolf ? Entity.fromMC(wolf) : null;
        }
        return this.target ? [this.target] : [];
    }

    selectWolf(soul, now) {
        const { boss, label, riddenId, lastOverlap } = soul;
        if (label) this.hp = readSlayerHealth(CombatBot.getCleanEntityName(label)) ?? this.hp;
        // The helper keeps a marker through brief separations. Never hit a wolf on that grace period alone.
        const canPossess = this.hp === null || this.hp > POLTERAGE_HP;
        const summon = canPossess && lastOverlap === now ? this.tracker.summons.get(riddenId) : null;
        const owner = ownerOf(summon);
        const ridden = !owner || owner === Player.getName().toLowerCase() ? summon : null;
        const position = CombatBot.getTargetPosition(boss);
        const landed = grounded(boss);
        const origin = this.anchor;
        if (this.windup) {
            if (!ridden && !landed) return null;
            this.endWindup();
            this.anchor = position;
            if (this.hp > POLTERAGE_HP && this.hp <= DEMATERIALIZATION_HP) this.attackAt = now + this.config.actionDelay();
        } else if (landed || ridden || !origin || position.y < origin.y || Math.hypot(position.x - origin.x, position.z - origin.z) > 0.05) {
            this.anchor = position;
        } else if (position.y - origin.y > 1.5) {
            this.windup = { point: Math.random() < 0.5 ? null : pointAroundSoul(boss) };
            this.status = 'Waiting for possession';
            return null;
        }

        if (now < this.attackAt) {
            this.status = 'Waiting to attack';
            return null;
        }
        if (ridden) {
            this.status = 'Attacking possessed wolf';
            return ridden.wolf;
        }
        this.status = 'Attacking Packmaster Soul';
        return boss;
    }

    watchWindup(boss) {
        const windup = this.windup;
        const player = Player.getPlayer();
        if (!windup.point && !boss.isInvisibleTo(player) && player.hasLineOfSight(boss)) {
            if (!Rotations.isTrackingEntity(boss) && Rotations.trackEntity(boss, this.config.bossRotation)) windup.request = Rotations.request;
            return;
        }
        if (!windup.point) windup.point = pointAroundSoul(boss);
        if (Rotations.lookAtVector(windup.point, this.config.bossRotation)) windup.request = Rotations.request;
    }

    endWindup() {
        const request = this.windup?.request;
        if (request && Rotations.request === request) Rotations.stop();
        this.windup = null;
    }

    moveOnTerrain(target, position, canHit, distance) {
        const aimed = canHit && Player.lookingAt();
        const blocker = aimed instanceof Entity && !CombatBot.sameTarget(aimed, target) && aimed.toMC();
        if (blocker instanceof WolfEntity && Raytrace.isLookingAtEntity(target, CombatBot.getMeleeReach(), true)) {
            const now = Date.now();
            if (this.blockedBy !== blocker.getId()) {
                this.blockedBy = blocker.getId();
                this.sidesteppingAt = now + this.config.clickDelay();
            }
            if (now >= this.sidesteppingAt && this.terrain.stepIntoView(target, false, CombatBot.getMeleeReach(), blocker.getBoundingBox())) return true;
        } else this.blockedBy = null;
        return super.moveOnTerrain(target, position, canHit, distance);
    }

    fightTarget(target) {
        if (target || !this.soul) return super.fightTarget(target);
        pauseMelee();
        this.terrain.hold();
        if (this.windup) this.watchWindup(this.soul.boss);
        const distance = CombatBot.getDistanceToPlayer(CombatBot.getTargetPosition(this.soul.boss)).distance;
        return this.defend(Date.now(), distance);
    }
}

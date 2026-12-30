import { Vec3d, WolfEntity } from '../../../utils/Constants';
import { Rotations } from '../../../utils/player/Rotations';
import { Raytrace } from '../../../utils/Raytrace';
import { GenericSlayerBoss, readSlayerHealth, slayerOwner } from '../../../utils/slayer/GenericSlayerBoss';
import { pauseMelee } from '../../../utils/slayer/SlayerItems';
import { sameEntityInstance } from '../../../utils/Utils';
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
        this.combatOptions.checkAim = (target, reach) => this.checkAim(target, reach);
    }

    pause() {
        this.aim = null;
        super.pause();
    }

    stop() {
        this.endWindup();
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
        this.scanAt = now;
        this.tracker.scan(World.getWorld(), Player.getPlayer(), now);
        const soul = this.ownedSoul(now);
        if (this.soul !== soul) {
            this.endWindup();
            this.aim = null;
            this.soul = soul;
            this.hp = null;
            this.anchor = null;
            this.attackAt = 0;
        }
        const wolf = soul && this.selectWolf(soul, now);
        if (!soul) this.status = 'Finding your Packmaster Soul';
        if (!sameEntityInstance(this.target, wolf)) {
            pauseMelee();
            this.aim = null;
            this.target = wolf ? Entity.fromMC(wolf) : null;
        }
        return this.target ? [this.target] : [];
    }

    selectWolf(soul, now) {
        const { boss, label, riddenId, lastOverlap } = soul;
        if (label) this.hp = readSlayerHealth(CombatBot.getCleanEntityName(label)) ?? this.hp;
        const canPossess = this.hp === null || this.hp > POLTERAGE_HP;
        const summon = canPossess ? this.tracker.summons.get(riddenId) : null;
        const owner = ownerOf(summon);
        const ridden = !owner || owner === Player.getName().toLowerCase() ? summon?.wolf : null;
        const possessing = ridden && lastOverlap === now;
        const position = CombatBot.getTargetPosition(boss);
        const landed = grounded(boss);
        const origin = this.anchor;
        if (this.windup) {
            if (!possessing && !landed) return null;
            this.endWindup();
            this.anchor = position;
            if (this.hp > POLTERAGE_HP && this.hp <= DEMATERIALIZATION_HP) this.attackAt = now + this.config.actionDelay();
        } else if (landed || possessing || !origin || position.y < origin.y || Math.hypot(position.x - origin.x, position.z - origin.z) > 0.05) {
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
        // A brief separation can keep the current target until the next check, but cannot end a windup.
        const keepRidden = this.aim && now < this.aim.until && this.aim.targetId === riddenId;
        if (ridden && (possessing || keepRidden)) {
            this.status = 'Attacking possessed wolf';
            return ridden;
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

    checkAim(target, reach) {
        const now = this.scanAt;
        if (this.aim && (now < this.aim.until || now === this.aim.checkedAt)) return this.aim.allowed;

        const aimed = Player.lookingAt();
        const wolf = aimed instanceof Entity && aimed.toMC();
        const matches = wolf instanceof WolfEntity && (CombatBot.sameTarget(wolf, target) || CombatBot.sameTarget(wolf, this.soul.boss));
        const allowed = matches && Raytrace.isLookingAtEntity(wolf, reach, true);
        const blocker = !matches && wolf instanceof WolfEntity && Raytrace.isLookingAtEntity(target, reach, true) ? wolf : null;
        const sidestep = blocker && blocker.getId() === this.aim?.blocker?.getId();
        const until = allowed ? now + this.config.clickDelay() : 0;
        this.aim = { checkedAt: now, until, targetId: target.toMC().getId(), allowed, blocker, sidestep };
        return allowed;
    }

    moveOnTerrain(target, position, canHit, distance, slide) {
        const blocker = canHit && this.aim?.sidestep && this.aim.blocker;
        if (blocker && blocker.isAlive() && this.terrain.stepIntoView(target, false, CombatBot.getMeleeReach(), { blocker: blocker.getBoundingBox() }))
            return true;
        return super.moveOnTerrain(target, position, canHit, distance, slide);
    }

    fightTarget(target) {
        if (target || !this.soul) return super.fightTarget(target);
        this.aim = null;
        pauseMelee();
        this.terrain.hold();
        if (this.windup) this.watchWindup(this.soul.boss);
        const distance = CombatBot.getDistanceToPlayer(CombatBot.getTargetPosition(this.soul.boss)).distance;
        return this.defend(Date.now(), distance);
    }
}

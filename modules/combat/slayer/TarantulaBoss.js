import { ArmorStandEntity, SpiderEntity, Vec3d } from '../../../utils/Constants';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { GenericSlayerBoss } from '../../../utils/slayer/GenericSlayerBoss';
import { pauseMelee } from '../../../utils/slayer/SlayerItems';
import { clipMotion, setStepKeys, stepTurn, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { setSneak } from '../../../utils/slayer/SlayerTerrain';
import { CombatBot } from '../CombatBot';
import { canShootEgg, exposedEggPoint, TarantulaGear } from './TarantulaGear';
import { BROOD_LABEL_HEIGHT, broodLabelDistanceSq, isBroodLabel, TarantulaTracker } from './TarantulaTracker';

const EGG_HEALTH = { III: 3, IV: 6, V: 9 };
const BOW_REACH = 24;
const BOW_SIGHT = { slide: true, distances: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.6, 2.4, 4, 6] };

// A nameplate can be closer to the rider. Primordial Jockeys reverse the usual spider and skeleton roles.
export function spiderBody(target, bodyClass = SpiderEntity) {
    const mob = target.toMC();
    const mount = mob.getVehicle();
    if (mount instanceof bodyClass && mount.isAlive()) return Entity.fromMC(mount);
    return mob instanceof bodyClass ? target : null;
}

export class TarantulaBoss extends GenericSlayerBoss {
    constructor(config) {
        super({
            ...config,
            gearClass: TarantulaGear,
            eggHealth: EGG_HEALTH[config.tierName],
            bossNames: ['Tarantula Broodfather', 'Primordial Broodfather', 'Conjoined Brood', 'Dinnerbone'],
            bossLabelCheck: (text) => isBroodLabel(text, config.tierName),
            bossLabelRange: BROOD_LABEL_HEIGHT,
            bossLabelDistanceSq: broodLabelDistanceSq,
            bossBody: spiderBody,
        });
    }

    start(origin) {
        super.start(origin);
        this.config.boss = 'Tarantula Broodfather';
        this.tracker = new TarantulaTracker(this.config);
        this.status = 'Finding your Broodfather';
    }

    clearBowStep() {
        if (this.bowStep && this.bowStep.sneak) setSneak(false);
        this.bowStep = null;
    }

    putAwayBow() {
        this.clearBowStep();
        this.climbing = false;
        this.gear.putAwayBow();
    }

    pause() {
        this.putAwayBow();
        super.pause();
    }

    stop() {
        super.stop();
        this.tracker = null;
        this.status = null;
    }

    fightTarget(target) {
        const now = Date.now();
        const position = CombatBot.getTargetPosition(target);
        if (position) this.tracker.update(target.toMC(), position, now);
        if (!position || this.tracker.ownerMismatch) {
            if (position) {
                this.target = null;
                CombatBot.setTarget(null);
                this.status = 'Boss owner mismatch';
            } else if (this.target) this.status = 'Waiting for combat target';
            else this.status = this.ownerStatus || 'Finding your Broodfather';
            this.putAwayBow();
            return super.fightTarget(null);
        }
        const distance = CombatBot.getDistanceToPlayer(position);
        if (this.tracker.aiming) return this.shootEggs(target.toMC(), position, distance, now);
        this.putAwayBow();
        this.config.boss = this.tracker.conjoined ? 'Conjoined Brood' : 'Tarantula Broodfather';
        this.status = this.config.boss + ' melee';
        return this.fightMelee(target, position, distance, now);
    }

    shootEggs(boss, position, distance, now) {
        if (Pathfinder.isPathing() || CombatBot.mobExit) CombatBot.cancelPath();
        CombatBot.setState('EGGS');
        pauseMelee();
        this.aim = null;
        this.footwork.reset();
        const tracker = this.tracker;
        const shot = tracker.selectEggShot();
        const bat = tracker.bat;
        const aim = shot ? shot.aim : bat ? bat.getEyePosition() : boss.position().add(0, 9.7, 0);
        if (shot) this.status = 'Egg Sacs: ' + tracker.eggs.size + ' (' + shot.targets.map((egg) => egg.hp).join('+') + ' HP)';
        else if (tracker.eggs.size) this.status = 'Moving to see Egg Sacs';
        else this.status = bat ? 'Clearing bats' : 'Waiting for Egg Sacs';
        this.moveForBow(position, distance.distanceFlat, shot);
        if (this.gear.support(now, distance.distance, tracker)) {
            this.gear.releaseBow();
            if (this.gear.pending?.key === 'slam') this.status = "Giant's Slam";
            return true;
        }
        if (!this.gear.equipBow(now, tracker.eggs.size > 0)) {
            this.status = 'Missing hotbar bow';
            return true;
        }
        const fire = shot ? shot.fire && !this.backOffStand(shot) : !!bat;
        if (this.gear.aimBow(aim, fire, now, shot && shot.targets.length > 1) && shot) {
            for (const egg of shot.targets) egg.shots.push({ damage: this.gear.bow.damage, until: now + 600 });
        }
        if (now < this.gear.drawFailedUntil) this.status = 'Cannot draw bow (check arrows)';
        return true;
    }

    backOffStand(shot) {
        if (this.gear.drawStarted) return false;
        // A right click on a nearby, pickable sac stand interacts with it instead of using the bow.
        const aimed = Player.lookingAt();
        const stand = aimed instanceof Entity && aimed.toMC();
        if (!(stand instanceof ArmorStandEntity) || !shot.targets.some((egg) => egg.entity === stand)) return false;
        const player = Player.getPlayer();
        if (player.onGround()) {
            const point = CombatBot.getTargetPosition(stand);
            this.terrain.keepDistance(point, CombatBot.getDistanceToPlayer(point).distanceFlat, player.entityInteractionRange() + stand.getBbWidth(), false);
        }
        return true;
    }

    moveForBow(position, distance, shot) {
        const player = Player.getPlayer();
        const tracker = this.tracker;
        // Keep the checked jump direction until landing, even if a sac comes into view near the apex.
        if (this.climbing && tracker.eggs.size && !player.onGround() && this.terrain.approach(position, false, false)) return;
        this.climbing = false;
        this.terrain.hold();
        if (shot || !player.onGround()) return this.clearBowStep();
        if (tracker.eggs.size) {
            if (this.stepForEgg(player)) return;
            const nest = tracker.landing || position;
            if (nest.y - player.getY() > player.maxUpStep() && this.terrain.approach(nest, false, false)) {
                this.climbing = Client.isKeyDown('space');
                return;
            }
        } else {
            this.clearBowStep();
            if (tracker.shootAt != null) return;
        }
        if (distance > 8) return this.terrain.approach(position, false, false);
        if (distance < 6) this.terrain.keepDistance(position, distance, 6, false);
    }

    stepForEgg(player) {
        const eggs = this.tracker.eggs;
        const step = this.bowStep;
        const target = step && eggs.get(step.id);
        // A narrow opening can fall between two probes on the next tick. Keep the checked spot while it is still reachable.
        if (target && target.uuid === step.uuid && player.tickCount < step.until && Math.abs(player.getY() - step.y) < 0.1) {
            const dx = step.x - player.getX();
            const dz = step.z - player.getZ();
            if (Math.hypot(dx, dz) <= 6 && canShootEgg(this.terrain.eye(false, step), target.aim, player) && this.canStep(player, dx, dz)) {
                return this.walkToShot(player, target.aim);
            }
        }
        this.clearBowStep();
        for (const egg of eggs.values()) {
            const canHit = (eye) => eye.distanceTo(egg.aim) <= BOW_REACH && canShootEgg(eye, egg.aim, player);
            const point = this.terrain.findViewStep(egg.entity, false, BOW_REACH, { ...BOW_SIGHT, canHit });
            if (!point) continue;
            this.bowStep = { ...point, id: egg.id, uuid: egg.uuid, until: player.tickCount + 40 };
            return this.walkToShot(player, egg.aim);
        }
        return false;
    }

    canStep(player, x, z) {
        const distance = Math.hypot(x, z);
        return distance < 0.01 || stride(player, x / distance, z / distance, distance, 0.65, false, this.terrain.safeStep) === WALK;
    }

    walkToShot(player, aim) {
        const step = this.bowStep;
        const eye = this.terrain.eye(false);
        const friction = World.getWorld().getBlockState(player.getBlockPosBelowThatAffectsMyMovement()).getBlock().getFriction();
        const drift = 1 / (1 - 0.91 * friction);
        const stop = clipMotion(player, new Vec3d(Player.getMotionX() * drift, 0, Player.getMotionZ() * drift));
        const dx = step.x - player.getX() - stop.x();
        const dz = step.z - player.getZ() - stop.z();
        const distance = Math.hypot(dx, dz);
        const landing = eye.add(stop);
        const coasting = distance < 0.001 || canShootEgg(landing, aim, player) || exposedEggPoint(landing, aim, player);
        // A single walking input can overshoot the entire opening at high speed.
        const tap = player.getSpeed() * (0.6 / friction) ** 3 * drift * 0.98;
        let fine = false;
        if (!coasting && distance < tap) {
            const x = stop.x() + (dx * tap) / distance;
            const z = stop.z() + (dz * tap) / distance;
            fine = !this.canStep(player, x, z) || !canShootEgg(eye.add(x, 0, z), aim, player);
        }
        if (fine || step.sneak) setSneak(fine);
        step.sneak = fine;
        if (coasting || (fine && !Player.isSneaking())) return true;
        setStepKeys(stepTurn(dx, dz));
        return true;
    }
}

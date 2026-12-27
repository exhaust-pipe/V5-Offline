import { SpiderEntity } from '../../../utils/Constants';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { GenericSlayerBoss } from '../../../utils/slayer/GenericSlayerBoss';
import { pauseMelee } from '../../../utils/slayer/SlayerItems';
import { CombatBot } from '../CombatBot';
import { TarantulaGear } from './TarantulaGear';
import { isBroodLabel, TarantulaTracker } from './TarantulaTracker';

const EGG_HEALTH = { III: 3, IV: 6, V: 9 };
const BOW_SIGHT = { slide: true, distances: [0.5, 1.2, 2.4, 4, 6] };

// A nameplate can be closer to the cave spider or skeleton riding the attackable body.
export function spiderBody(target) {
    const mob = target.toMC();
    const mount = mob.getVehicle();
    if (mount instanceof SpiderEntity && mount.isAlive()) return Entity.fromMC(mount);
    return mob instanceof SpiderEntity ? target : null;
}

export class TarantulaBoss extends GenericSlayerBoss {
    constructor(config) {
        super({
            ...config,
            gearClass: TarantulaGear,
            eggHealth: EGG_HEALTH[config.tierName],
            bossNames: ['Tarantula Broodfather', 'Primordial Broodfather', 'Conjoined Brood', 'Dinnerbone'],
            bossLabelCheck: (text) => isBroodLabel(text, config.tierName),
        });
    }

    start(origin) {
        super.start(origin);
        this.config.boss = 'Tarantula Broodfather';
        this.tracker = new TarantulaTracker(this.config);
        this.status = 'Finding your Broodfather';
    }

    pause() {
        this.gear.putAwayBow();
        super.pause();
    }

    stop() {
        super.stop();
        this.tracker = null;
        this.status = null;
    }

    getTargets() {
        const targets = super.getTargets();
        if (!this.target) return targets;
        this.target = spiderBody(this.target);
        return [this.target];
    }

    fightTarget(target) {
        const now = Date.now();
        const position = CombatBot.getTargetPosition(target);
        if (position) this.tracker.update(target.toMC(), position, now);
        if (!position || this.tracker.ownerMismatch) {
            if (position) {
                this.target = null;
                CombatBot.setTarget(null);
            }
            this.gear.putAwayBow();
            this.status = 'Finding your Broodfather';
            return super.fightTarget(null);
        }
        const distance = CombatBot.getDistanceToPlayer(position);
        if (this.tracker.aiming) return this.shootEggs(target.toMC(), position, distance, now);
        this.gear.putAwayBow();
        this.config.boss = this.tracker.conjoined ? 'Conjoined Brood' : 'Tarantula Broodfather';
        this.status = this.config.boss + ' melee';
        return this.fightMelee(target, position, distance, now);
    }

    shootEggs(boss, position, distance, now) {
        if (Pathfinder.isPathing() || CombatBot.mobExit) CombatBot.cancelPath();
        CombatBot.setState('EGGS');
        pauseMelee();
        this.meleeMovement?.reset();
        const tracker = this.tracker;
        const shot = tracker.selectEggShot();
        const bat = tracker.bat;
        const aim = shot ? shot.aim : bat ? bat.getEyePosition() : boss.position().add(0, 9.7, 0);
        if (shot) this.status = 'Egg Sacs: ' + tracker.eggs.size + ' (' + shot.targets.map((egg) => egg.hp).join('+') + ' HP)';
        else if (tracker.eggs.size) this.status = 'Moving to see Egg Sacs';
        else this.status = bat ? 'Clearing bats' : 'Waiting for Egg Sacs';
        this.terrain.hold();
        if (!shot) this.moveForBow(position, distance.distanceFlat);
        if (this.gear.support(now, distance.distance, tracker)) {
            this.gear.releaseBow();
            if (this.gear.pending?.key === 'slam') this.status = "Giant's Slam";
            return true;
        }
        if (!this.gear.equipBow(now, tracker.eggs.size > 0)) {
            this.status = 'Missing hotbar bow';
            return true;
        }
        const fire = shot ? shot.fire : !!bat;
        if (this.gear.aimBow(aim, fire, now, shot && shot.targets.length > 1) && shot) {
            for (const egg of shot.targets) egg.shots.push({ damage: this.gear.bow.damage, until: now + 600 });
        }
        if (now < this.gear.drawFailedUntil) this.status = 'Cannot draw bow (check arrows)';
        return true;
    }

    moveForBow(position, distance) {
        if (distance > 8) return this.terrain.approach(position, false, false);
        for (const egg of this.tracker.eggs.values()) {
            if (this.terrain.stepIntoView(egg.entity, false, 24, BOW_SIGHT)) return;
        }
        if (distance < 6) this.terrain.keepDistance(position, distance, 6);
    }
}

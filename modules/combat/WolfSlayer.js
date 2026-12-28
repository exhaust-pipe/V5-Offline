import { HubSlayerMacro } from '../../utils/slayer/HubSlayerMacro';
import { getArea } from '../../utils/TabListUtils';
import { PackmasterBoss } from './slayer/PackmasterBoss';
import { inRestlessFarm, RestlessCaveRoute } from './slayer/RestlessCaveRoute';
import { WolfGear } from './slayer/WolfGear';

const MINIBOSSES = ['Pack Enforcer', 'Sven Follower', 'Sven Alpha', 'Follower Soul', 'Primal Soul'];
const AREAS = {
    Ruins: {
        island: 'Hub',
        restoreDisplacedItem: false,
        destination: [-225, 91, 63],
        names: ['Wolf', 'Old Wolf', ...MINIBOSSES],
        boundaryCheck: (x, y, z) => x >= -300 && x <= -150 && y >= 55 && y <= 155 && z >= 25 && z <= 150,
    },
    'Moonglade Marsh': {
        island: 'Galatea',
        restoreDisplacedItem: true,
        destination: [-615, 73, 71],
        names: ['Restless Spirit', 'Poochtergeist', ...MINIBOSSES],
        boundaryCheck: (x, y, z) => x >= -730 && x <= -595 && y >= 50 && y <= 85 && z >= 15 && z <= 115,
    },
};

class WolfSlayer extends HubSlayerMacro {
    constructor() {
        super({
            type: 'Wolf',
            description: 'Hunt Sven Packmaster I-V in the Ruins or Restless Cave.',
            boss: 'Sven Packmaster',
            maxTier: 5,
            bossModules: { 5: PackmasterBoss },
            gearClass: WolfGear,
            priorityNames: MINIBOSSES,
            checkVisibility: false,
        });
        this.farmArea = 'Ruins';
        this.addMultiToggle(
            'Farm Area',
            Object.keys(AREAS),
            true,
            (selected) => {
                this.farmArea = selected.find((option) => option.enabled)?.name || 'Ruins';
                const inHub = AREAS[this.farmArea].island === 'Hub';
                this.hubLimit.visible = inHub;
                this.areaLimit.visible = inHub;
            },
            'Moonglade Marsh uses /warp galatea. Keep Superboom TNT or InfiniBoom™ TNT in the hotbar for the Restless Cave entrance.',
            this.farmArea
        );
        this.option(
            'smash',
            'Auto ME SMASH HEAD',
            'Use Edible Mace or its upgrades in the Slayer Weapon Slot during boss fights. Cooldown increases with Bloodfrenzy removed.'
        );
    }

    onEnable() {
        Object.assign(this.config, AREAS[this.farmArea], { area: this.farmArea, resumeBossImmediately: this.tier === 5 });
        super.onEnable();
    }

    onQuestLine(message) {
        this.bossModule.gear.onChat(message);
        super.onQuestLine(message);
    }

    onIsland() {
        return this.config.island === 'Galatea' ? ['Galatea', 'Moonglade Marsh'].includes(getArea()) : super.onIsland();
    }

    warpCommand(force) {
        return this.config.island === 'Galatea' ? 'warp galatea' : super.warpCommand(force);
    }

    atFarmArea() {
        return this.config.island === 'Galatea' ? Player.getPlayer().onGround() && inRestlessFarm(this.config) : super.atFarmArea();
    }

    travel() {
        if (this.config.island === 'Hub') return super.travel();
        if (!this.route) {
            if (this.pathPending || this.atFarmArea()) {
                this.pathFromPlayer = true;
                return super.travel();
            }
            this.route = new RestlessCaveRoute(this.config, this.combatSlot, () => this.randomDelay(true));
        }
        this.route.tick();
        if (this.route.error) {
            const reason = this.route.error + '. ' + this.locationDetails();
            return this.route.pathFailed ? this.travelFailed(reason) : this.fail(reason);
        }
        if (this.route.arrived) {
            this.route = null;
            this.transition(this.afterTravel);
        }
    }

    stopCombat() {
        this.route?.stop();
        this.route = null;
        super.stopCombat();
    }

    overlayFields() {
        return {
            ...super.overlayFields(),
            Route: () => this.route?.status || '-',
        };
    }
}

new WolfSlayer();

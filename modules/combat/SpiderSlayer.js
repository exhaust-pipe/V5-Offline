import { BP, SpiderEntity } from '../../utils/Constants';
import PathConfig from '../../utils/pathfinder/PathConfig';
import Pathfinder from '../../utils/pathfinder/PathFinder';
import { SlayerMacro } from '../../utils/slayer/SlayerMacro';
import { getArea } from '../../utils/TabListUtils';
import { subArea } from '../../utils/Utils';
import { spiderBody, TarantulaBoss } from './slayer/TarantulaBoss';

const Skeleton = net.minecraft.world.entity.monster.skeleton.Skeleton;
const WitherBoss = net.minecraft.world.entity.boss.wither.WitherBoss;
const CachedWorld = com.chattriggers.ctjs.api.world.pathfinding.CachedWorld;
const DEN = "Spider's Den";
const DESERT = 'Burning Desert';
const PRIMORDIAL_JOCKEY = 'primordial jockey';
const MINIBOSSES = ['Tarantula Vermin', 'Tarantula Beast', 'Mutant Tarantula', PRIMORDIAL_JOCKEY, 'Primordial Viscount'];
const DESERT_PRIORITY = ['Vanquisher', ...MINIBOSSES];
const SPIDERS = ['Splitter Spider', 'Weaver Spider', 'Dasher Spider', 'Voracious Spider', 'Spider Jockey'];
const AREAS = {
    'Spider Mound': {
        island: DEN,
        warp: 'nest',
        destination: [-186, 87, -302],
        names: [...SPIDERS, 'Broodmother', 'Cave Spider', ...MINIBOSSES],
        boundaryCheck: (x, y, z) => x >= -240 && x <= -135 && y >= 75 && y <= 185 && z >= -360 && z <= -245,
    },
    "Arachne's Burrow": {
        island: DEN,
        warp: 'arachne',
        destination: [-325, 78, -238],
        names: [...SPIDERS, "Arachne's Keeper", ...MINIBOSSES],
        boundaryCheck: (x, y, z) =>
            x >= -350 && x <= -170 && y >= 35 && y <= 85 && z >= -325 && z <= -150 && !(x >= -316 && x <= -254 && z >= -205) && (x < -240 || y < 75),
    },
    [DESERT]: {
        island: 'Crimson Isle',
        warp: 'crimson',
        destination: [-485, 93, -720],
        names: ['Flaming Spider', ...DESERT_PRIORITY],
        boundaryCheck: (x, y, z) => x >= -605 && x <= -395 && y >= 70 && y <= 135 && z >= -905 && z <= -625,
    },
};

function mountedJockeyName(mob) {
    // The rider and mount can arrive before the floating nameplate.
    if (mob instanceof SpiderEntity && mob.getVehicle() instanceof Skeleton && mob.isAlive()) return PRIMORDIAL_JOCKEY;
}

function waypoint(x, y, z) {
    const world = World.getWorld();
    if (!CachedWorld.getChunk(x >> 4, z >> 4)) return null;
    for (let offset = 0; offset <= 20; offset++) {
        for (const ground of offset ? [y - offset, y + offset] : [y]) {
            if (Pathfinder.isWalkColumnValid(x, ground, z) && world.getFluidState(new BP(x, ground + 1, z)).isEmpty()) return [x, ground, z];
        }
    }
    return null;
}

// From /warp crimson the desert is over 300 blocks away, beyond a fresh client's chunk cache.
function approachGoals(destination, attempt) {
    const dx = destination[0] - Player.getX();
    const dz = destination[2] - Player.getZ();
    const distance = Math.hypot(dx, dz);
    for (const step of [96, 64, 40, 24].slice(attempt)) {
        if (distance <= step + 5) continue;
        const ratio = step / distance;
        const y = Math.round((Player.getY() - 1) * (1 - ratio) + destination[1] * ratio);
        const goals = [];
        for (const side of [0, -0.25, 0.25, -0.5, 0.5]) {
            const x = Math.floor(Player.getX() + (dx - dz * side) * ratio);
            const z = Math.floor(Player.getZ() + (dz + dx * side) * ratio);
            const point = waypoint(x, y, z);
            if (point) goals.push(point);
        }
        if (goals.length) return goals;
    }
    return null;
}

class SpiderSlayer extends SlayerMacro {
    constructor() {
        super({
            type: 'Spider',
            description: "Hunt Tarantula Broodfathers I-V in the Spider's Den or Burning Desert.",
            tooltip: 'Select a melee weapon slot. Keep a bow in another hotbar slot for Tier III and above. A Mosquito or Spider Shortbow is recommended.',
            boss: 'Tarantula Broodfather',
            maxTier: 5,
            bossModule: TarantulaBoss,
            bossClass: SpiderEntity,
            bossLabelRange: 2.4,
            requireOwner: true,
            resumeBossImmediately: true,
            restoreDisplacedItem: true,
            labelRange: 1.8,
            labelCheck: (name) => !name.includes('primordial broodmother'),
            labelTarget: (name, target) => {
                const isWither = target.toMC() instanceof WitherBoss;
                if (name.includes('vanquisher') !== isWither) return null;
                if (isWither) return target;
                return spiderBody(target, name.includes(PRIMORDIAL_JOCKEY) ? Skeleton : SpiderEntity);
            },
            checkVisibility: false,
        });
        this.farmArea = 'Spider Mound';
        this.addMultiToggle(
            'Farm Area',
            Object.keys(AREAS),
            true,
            (selected) => (this.farmArea = selected.find((option) => option.enabled)?.name || 'Spider Mound'),
            'Uses /warp spider or /warp crimson. Enable nest or arachne under Pathfinding if unlocked. Applies on the next start.',
            this.farmArea
        );
        const areaLimit = this.addAreaPlayerLimit(
            2,
            'Maximum players in the Burning Desert, including yourself. Other players count only if present at two consecutive quest starts. 0 disables this check.'
        );
        Object.defineProperty(areaLimit, 'visible', { get: () => this.farmArea === DESERT });
        this.bats = 'Ignore';
        const bats = this.addMultiToggle(
            'Bat Barrage',
            ['Ignore', 'Bow', "Giant's Sword + Bow"],
            true,
            (selected) => (this.bats = selected.find((option) => option.enabled)?.name || 'Ignore'),
            "Clear visible bats while waiting for Egg Sacs. Giant's Sword uses Giant's Slam when ready, then switches to the bow. Eggs take priority.",
            this.bats
        );
        Object.defineProperty(bats, 'visible', { get: () => this.tier >= 4 });
        this.trackBossBlocks();
    }

    onEnable() {
        const tier = this.tier;
        const desert = this.farmArea === DESERT;
        Object.assign(this.config, AREAS[this.farmArea], {
            area: this.farmArea,
            priorityNames: desert ? DESERT_PRIORITY : MINIBOSSES,
            mobAlias: tier === 5 ? mountedJockeyName : null,
            bats: tier >= 4 && this.bats !== 'Ignore',
            slam: tier >= 4 && this.bats === "Giant's Sword + Bow",
            entityCheck: (mob) => {
                if (mob instanceof WitherBoss) return desert;
                if (!(mob instanceof SpiderEntity)) return tier === 5 && mob instanceof Skeleton;
                return !mob.isPassenger() && (Math.abs(mob.getY() - Player.getY()) < 7 || Player.getPlayer().hasLineOfSight(mob));
            },
        });
        super.onEnable();
    }

    resetIsland() {
        this.previousPlayers = null;
        this.areaPlayers = null;
    }

    checkPopulation(stage, newQuest) {
        if (stage !== 'quest' || this.config.area !== DESERT || !this.onIsland()) return false;
        // Rechecking an ongoing quest after a travel retry must not count as another quest start.
        if (!newQuest && this.previousPlayers) return false;
        const players = new Set(this.getAreaPlayers().map((player) => String(player.getUUID())));
        players.delete(String(Player.getUUID()));
        let count = this.config.boundaryCheck(Player.getX(), Player.getY(), Player.getZ()) ? 1 : 0;
        for (const id of players) {
            if (this.previousPlayers?.has(id)) count++;
        }
        this.previousPlayers = players;
        return this.checkAreaPopulation(count);
    }

    onQuestLine(message) {
        this.bossModule?.tracker?.onChat(message);
        super.onQuestLine(message);
    }

    onIsland() {
        return this.config.island === DEN ? ["Spider's Den", 'Spider Den', 'Spiders Den'].includes(getArea()) : super.onIsland();
    }

    warpCommand() {
        if (this.config.island !== DEN) return 'warp crimson';
        const unlocked = PathConfig.getAreaWarpPoints(DEN).some((point) => point.warp === this.config.warp);
        return unlocked ? 'warp ' + this.config.warp : 'warp spider';
    }

    atFarmArea() {
        if (!Player.getPlayer().onGround() || !super.atFarmArea()) return false;
        const [x, y, z] = this.config.destination;
        return subArea() === this.config.area || Math.hypot(Player.getX() - x, Player.getY() - y, Player.getZ() - z) <= 8;
    }

    travelPlan() {
        const point = this.config.destination;
        const [x, , z] = point;
        if (this.pathAttempts || !CachedWorld.getChunk(x >> 4, z >> 4)) {
            const goals = approachGoals(point, this.pathAttempts);
            if (goals) return { goals, intermediate: true };
        }
        return { goals: Pathfinder.nearbyWalkGoals(point) };
    }

    overlayFields() {
        const fields = { Area: () => this.config.area || this.farmArea };
        if (this.config.area === DESERT) fields['Area Players'] = () => this.areaPlayers ?? 'Unknown';
        return fields;
    }
}

new SpiderSlayer();

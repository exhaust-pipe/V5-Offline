import { EndermanEntity } from '../../utils/Constants';
import { ClientboundBlockUpdatePacket, ClientboundSectionBlocksUpdatePacket } from '../../utils/Packets';
import PathConfig from '../../utils/pathfinder/PathConfig';
import { getLobbyId } from '../../utils/player/ServerInfo';
import { MAX_ATTEMPTS, SlayerMacro } from '../../utils/slayer/SlayerMacro';
import { getArea } from '../../utils/TabListUtils';
import { EndermanRoute, inEndFarm, isPortalTeleport } from './slayer/EndermanRoute';
import { VoidgloomBoss } from './slayer/VoidgloomBoss';

const MINIBOSSES = ['Voidling Devotee', 'Voidling Radical', 'Voidcrazed Maniac'];
const AREAS = {
    'Void Sepulture': {
        warp: 'sepulture',
        destination: [-570, 7, -318],
        names: ['Voidling Fanatic', 'Voidling Extremist', ...MINIBOSSES],
        boundaryCheck: (x, y, z) => x >= -630 && x <= -525 && y >= 0 && y <= 60 && z >= -390 && z <= -303,
    },
    'Zealot Bruiser Hideout': {
        warp: 'end',
        destination: [-618, 85, -204],
        names: ['Zealot Bruiser', 'Special Zealot', ...MINIBOSSES],
        boundaryCheck: (x, y, z) => x >= -680 && x <= -545 && y >= 65 && y <= 106 && z >= -255 && z <= -150,
    },
    "Dragon's Nest": {
        warp: 'drag',
        destination: [-620, 8, -293],
        names: ['Zealot', ...MINIBOSSES],
        boundaryCheck: (x, y, z) => x >= -755 && x <= -600 && y >= 0 && y <= 42 && z >= -355 && z <= -195,
    },
};

class EndermanSlayer extends SlayerMacro {
    constructor() {
        super({
            type: 'Enderman',
            description: 'Hunt Voidgloom Seraphs in The End.',
            tooltip: 'Select a melee weapon slot. Keep optional abilities and a shortbow in the hotbar. Settings apply on the next start.',
            island: 'The End',
            boss: 'Voidgloom Seraph',
            defaultTier: 4,
            maxTier: 4,
            bossModule: VoidgloomBoss,
            bossClass: EndermanEntity,
            bossNames: ['Voidgloom Seraph', 'Hit'],
            bossLabelRange: 1.8,
            requireOwner: true,
            immediateBoss: true,
            restoreDisplacedItem: true,
            entityClass: EndermanEntity,
            priorityNames: [...MINIBOSSES, 'Special Zealot'],
            checkVisibility: false,
        });
        this.farmArea = 'Void Sepulture';
        this.addMultiToggle(
            'Farm Area',
            Object.keys(AREAS),
            true,
            (selected) => {
                this.farmArea = selected.find((option) => option.enabled)?.name || 'Void Sepulture';
            },
            'Uses unlocked End warps from Pathfinding settings. From /warp end, descends the shaft and uses the selected platform or portal.',
            this.farmArea
        );

        this.addBossMovementSettings();
        this.option('shortbow', 'Bow Hitshield', 'Aim at the feet with Terminator or Juju Shortbow. Back away below 3 blocks and stop beyond 6.', false);
        this.option('summons', 'Summon on Hitshield', 'Stand to summon selected souls once at the start of each hitshield before resuming combat.');
        this.option('soulcry', 'Auto Soulcry', 'Keep attacking during Slayer Click Delay, then briefly release attack to activate Soulcry.');
        this.option('deploy', 'Auto Deployable', 'Place a Power Orb or Flare during the fight.');
        this.option('healing', 'Auto Healing', 'Use a healing wand or Zombie Sword. Wait half a fresh random Click Delay after switching and again after use.');
        this.option('buffs', 'Damage Buffs', 'Use Weird Tuba and Fire Veil Wand in melee when health and mana allow.', false);
        this.option('sneak', 'Final Destination', 'Stay sneaking during melee and bow hitshields, including abilities and hotbar swaps.');
        const warpTiming = 'Turn at Boss Rotation Speed, then wait for Slayer Click Delay before using an etherwarp-enabled AOTV or AOTE.';
        this.option('retreat', 'Etherwarp on Hitshield', `Reposition if the boss is too close to shoot. ${warpTiming}`, false);
        this.option('etherwarp', 'Etherwarp to Glyph', `Warp to distant beacons or walk if the warp is unavailable or fails. ${warpTiming}`);
        this.on('actionBar', (text) => this.bossModule.readVitals(ChatLib.removeFormatting(text))).setCriteria('${text}');
        this.on('packetReceived', (packet) => {
            const tracker = this.bossModule.tracker;
            if (tracker) tracker.blockUpdate(packet.getPos(), packet.getBlockState());
        }).setFilteredClass(ClientboundBlockUpdatePacket);
        this.on('packetReceived', (packet) => {
            const tracker = this.bossModule.tracker;
            if (tracker) packet.runUpdates((pos, state) => tracker.blockUpdate(pos, state));
        }).setFilteredClass(ClientboundSectionBlocksUpdatePacket);
    }

    option(key, title, description, initial = true) {
        this.config[key] = initial;
        this.addToggle(title, (value) => (this.config[key] = !!value), description, initial);
    }

    onEnable() {
        this.lobbyHop = null;
        this.gateHops = 0;
        Object.assign(this.config, AREAS[this.farmArea], { area: this.farmArea });
        super.onEnable();
    }

    onIsland() {
        return ['The End', 'End'].includes(getArea());
    }

    atFarmArea() {
        return Player.getPlayer().onGround() && inEndFarm(this.config);
    }

    resetIsland() {
        this.portalArrivalUntil = 0;
    }

    onFailsafeTrigger(event) {
        if (event.type === 'TP' && (this.route || Date.now() < this.portalArrivalUntil) && isPortalTeleport(this.config, event.details)) return;
        super.onFailsafeTrigger(event);
    }

    switchLobby(reason) {
        if (this.failsafeHopAt === null) {
            this.stopCombat();
            this.pathPending = false;
            this.failsafeHopAt = Date.now() + this.randomDelay();
        }
        if (Date.now() < this.failsafeHopAt) return;
        this.gateHops = 0;
        this.switchEndLobby(reason);
    }

    switchEndLobby(reason) {
        if (this.inBossPhase()) {
            this.route = null;
            this.lobbyHop = null;
            return;
        }
        if (++this.gateHops > MAX_ATTEMPTS) return this.fail('Could not find another End lobby.');
        this.stopCombat();
        this.questVerified = false;
        this.warpAttempts = 0;
        this.lobbyHop = { previous: getLobbyId(), returning: false };
        this.message('&e' + reason + ' Switching End lobbies (' + this.gateHops + '/' + MAX_ATTEMPTS + ').');
        this.warpTo('warp hub');
    }

    checkIsland() {
        if (this.lobbyHop) {
            if (!this.lobbyHop.returning) {
                if (getArea() === 'Hub') {
                    this.lobbyHop.returning = true;
                    this.warpTo(this.warpCommand());
                } else if (Date.now() >= this.deadline) this.switchEndLobby('Hub transfer timed out.');
                return;
            }
            if (this.onIsland()) {
                const current = getLobbyId();
                if (this.lobbyHop.previous && !current && Date.now() < this.readyAt + 2000) return;
                if (current && current === this.lobbyHop.previous) return this.switchEndLobby('Returned to the same End lobby.');
                this.lobbyHop = null;
            }
        }
        super.checkIsland();
    }

    travel() {
        if (!this.route) {
            if (this.pathPending || this.atFarmArea()) {
                this.pathFromPlayer = true;
                return super.travel();
            }
            this.route = new EndermanRoute(this.config, this.combatSlot);
        }
        this.route.tick();
        if (this.route.switchLobby) return this.switchEndLobby('Dragon gate is still blocked.');
        if (this.route.error) return this.fail(this.route.error + '. ' + this.locationDetails());
        if (this.route.arrived) {
            // TP reports can arrive up to five seconds after the route has finished.
            this.portalArrivalUntil = Date.now() + 5000;
            this.gateHops = 0;
            this.route = null;
            this.transition(this.afterTravel);
        }
    }

    stopCombat() {
        this.failsafeHopAt = null;
        this.route = null;
        super.stopCombat();
    }

    overlayFields() {
        return {
            Route: () => (this.route ? this.route.status : '-'),
            'Seraph HP': () => {
                const hp = this.bossModule?.tracker?.hp;
                return hp == null ? '-' : (hp / 1000000).toFixed(2) + 'M';
            },
        };
    }

    warpCommand() {
        const unlocked = PathConfig.getAreaWarpPoints(this.config.island);
        return unlocked.some((point) => point.warp === this.config.warp) ? 'warp ' + this.config.warp : 'warp end';
    }
}

new EndermanSlayer();

import { CombatBot } from '../../modules/combat/CombatBot';
import { ArmorStandEntity } from '../Constants';
import { finiteNumber } from '../NumberUtils';
import { closeInventory, getGuiName } from '../player/Inventory';
import { Rotations } from '../player/Rotations';
import { Raytrace } from '../Raytrace';
import { getTabListNames } from '../TabListUtils';
import { MAX_ATTEMPTS, SlayerMacro } from './SlayerMacro';

const HUB_SELECTOR = [-5.5, 69, -22.5];
const SELECTOR = 'Opening Hub Selector';
const HOP = 'Switching Hub';
const clean = (value) => ChatLib.removeFormatting(String(value ?? '')).trim();

export class HubSlayerMacro extends SlayerMacro {
    constructor(config) {
        super({ ...config, island: 'Hub' });
        this.maxPlayers = 5;
        this.maxAreaPlayers = 1;
        this.hubLimit = this.addSlider(
            'Slayer Hub Player Limit',
            0,
            60,
            5,
            (value) => (this.maxPlayers = Math.max(0, Math.min(60, Math.round(finiteNumber(value, 5))))),
            'Maximum Hub population, including yourself. Checked on entering a Hub and after each completed quest. Uses the Hub Selector to find a small random Hub. 0 disables this check.'
        );
        this.addSlider(
            'Slayer Area Player Limit',
            0,
            5,
            1,
            (value) => (this.maxAreaPlayers = Math.max(0, Math.min(5, Math.round(finiteNumber(value, 1))))),
            'Maximum loaded players in the Slayer area, including yourself and excluding NPCs. Checked on arrival and after each completed quest. 0 disables this check.'
        );
    }

    overlayFields() {
        return {
            'Hub Players': () => (this.config.island === 'Hub' ? (this.players ?? 'Unknown') : '-'),
            'Area Players': () => this.areaPlayers ?? 'Unknown',
        };
    }

    resetIsland() {
        this.players = null;
        this.areaPlayers = null;
        this.populationStableAt = 0;
        this.hopAttempts = 0;
    }

    warpCommand(force) {
        return force ? 'warp hub' : 'hub';
    }

    pathTo(...args) {
        this.areaPlayers = null;
        super.pathTo(...args);
    }

    readPopulation() {
        const lines = [...getTabListNames(), TabList.getHeader(), TabList.getFooter()];
        for (const line of lines) {
            for (const text of clean(line).split('\n')) {
                const match = text.trim().match(/^Players\s*[:(]\s*([\d,]+)/i);
                if (match && Number(match[1].replace(/,/g, '')) >= 1) return Number(match[1].replace(/,/g, ''));
            }
        }
        return null;
    }

    checkPopulation(stage) {
        if (!this.onIsland() || (stage !== 'completed' && this.inBossPhase())) return false;
        if (stage === 'area') return this.areaPlayers === null && this.checkAreaPopulation();
        if (this.config.island !== 'Hub') return stage === 'completed' && this.checkAreaPopulation();
        const count = this.readPopulation();
        if (this.maxPlayers > 0 && stage === 'island') {
            if (count === null) {
                if (Date.now() >= this.deadline) this.fail('Cannot read the Hub player count from Tab. Enable the Players widget.');
                return true;
            }
            if (this.players !== count || !this.populationStableAt) {
                this.players = count;
                this.populationStableAt = Date.now() + 1000;
            }
            if (Date.now() < this.populationStableAt) return true;
        }
        this.players = count;
        if (this.maxPlayers > 0 && count !== null && count > this.maxPlayers) {
            this.switchLobby();
            return true;
        }
        return stage === 'completed' && this.checkAreaPopulation();
    }

    checkAreaPopulation() {
        this.areaPlayers = World.getAllPlayers().filter(
            (player) => player.getUUID().version() === 4 && this.config.boundaryCheck(player.getX(), player.getY(), player.getZ())
        ).length;
        if (this.maxAreaPlayers <= 0 || this.areaPlayers <= this.maxAreaPlayers) return false;
        this.switchLobby(`${this.config.area} has ${this.areaPlayers} players (limit ${this.maxAreaPlayers}).`);
        return true;
    }

    switchLobby(reason = `Hub has ${this.players} players (limit ${this.maxPlayers}).`) {
        if (this.config.island !== 'Hub') return super.switchLobby(reason);
        this.message(`${reason} Finding another Hub.`);
        this.questVerified = false;
        this.selectorClicks = 0;
        this.selectorAimed = false;
        if (Client.isInGui()) closeInventory();
        const npc = this.findSelector();
        const position = npc ? CombatBot.getTargetPosition(npc) : { x: HUB_SELECTOR[0], y: HUB_SELECTOR[1], z: HUB_SELECTOR[2] };
        this.pathTo(CombatBot.buildPathGoals(position), SELECTOR, 'Hub Selector');
    }

    isSlayerGui(name) {
        return super.isSlayerGui(name) || name?.includes('Hub Selector');
    }

    tickMenu(guiReady) {
        if (this.state === SELECTOR) {
            if (guiReady) this.openSelector();
            else if (Date.now() >= this.deadline) this.fail('Hub Selector did not finish loading.');
        } else if (this.state === HOP) {
            if (Date.now() < this.deadline) return;
            if (this.hopAttempts >= MAX_ATTEMPTS) return this.fail('Random Hub did not transfer you. Check small-Hub access.');
            this.selectorClicks = 0;
            this.transition(SELECTOR, 0, true);
        } else super.tickMenu(guiReady);
    }

    findSelector() {
        const named = World.getAllEntities().find((entity) => clean(entity.getName()).toLowerCase() === 'hub selector');
        if (!named) return null;
        return named.toMC() instanceof ArmorStandEntity ? CombatBot.resolveNametagTarget(named, World.getAllPlayers()) : named;
    }

    openSelector() {
        // A final kill can spawn the boss while walking to the selector.
        if (this.inBossPhase()) {
            if (Client.isInGui()) closeInventory();
            return this.checkIsland();
        }
        if (getGuiName()?.includes('Hub Selector')) {
            const random = this.findMenuItem('Random Hub');
            if (random) {
                this.hopAttempts++;
                this.click(random, HOP, 'RIGHT');
                return;
            }
            if (Date.now() >= this.deadline) this.fail('Random Hub is unavailable in the Hub Selector.');
            return;
        }
        if (Client.isInGui()) {
            closeInventory();
            this.defer(250, true);
            return;
        }
        const npc = this.findSelector();
        if (!npc) {
            if (Date.now() >= this.deadline) this.fail('Cannot find the Hub Selector NPC.');
            return;
        }
        const position = CombatBot.getTargetPosition(npc);
        if (CombatBot.getDistanceToPlayer(position).distance > 3.5) {
            this.pathTo(CombatBot.buildPathGoals(position), SELECTOR, 'Hub Selector');
            return;
        }
        if (this.selectorAimed) {
            this.selectorAimed = false;
            if (Raytrace.isLookingAtEntity(npc, 4.5)) {
                Client.leftClick();
                this.defer(4000, true);
            }
            return;
        }
        if (this.selectorClicks >= MAX_ATTEMPTS || Date.now() >= this.deadline) return this.fail('Hub Selector did not open.');
        if (Rotations.active) return;
        this.selectorClicks++;
        const revision = this.revision;
        Rotations.lookAtVector([position.x, position.y + 1.5, position.z]);
        Rotations.onComplete(() => {
            if (!this.enabled || this.state !== SELECTOR || revision !== this.revision) return;
            this.selectorAimed = true;
            this.defer(0, true);
        });
    }
}

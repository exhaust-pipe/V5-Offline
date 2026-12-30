import { Chat } from './Chat';
import { Blocks, BP } from './Constants';
import { Flowstate } from './Flowstate';
import { Executor } from './ThreadExecutor';
import { guardWorldCallback } from './ScheduleTask';
import { Utils } from './Utils';
import { v5Command } from './V5Commands';
import Pathfinder from './pathfinder/PathFinder';
import { expectGui, expectToolSync, protectedHotbarSlots } from './player/ExpectedActions';
import { findPhoneSlot, Guis, openInventory, toolId } from './player/Inventory';
import { GuiStability } from './player/GuiStability';
import { Rotations } from './player/Rotations';
import { TabListUtils } from './TabListUtils';

const BLOCK_HARDNESS_DATA = {
    'minecraft:polished_diorite': { hardness: 2000, name: 'Titanium' },
    'minecraft:light_blue_wool': { hardness: 1500, name: 'Blue Mithril' },
    'minecraft:prismarine': { hardness: 800, name: 'Prismarine Mithril' },
    'minecraft:prismarine_bricks': { hardness: 800, name: 'Prismarine Mithril' },
    'minecraft:dark_prismarine': { hardness: 800, name: 'Prismarine Mithril' },
    'minecraft:cyan_terracotta': { hardness: 500, name: 'Gray Mithril' },
    'minecraft:gray_wool': { hardness: 500, name: 'Gray Mithril' },
    'minecraft:packed_ice': { hardness: 6000, name: 'Glacite' },
    'minecraft:clay': { hardness: 5600, name: 'Tungsten Clay' },
    'minecraft:infested_cobblestone': { hardness: 5600, name: 'Tungsten Cobble' },
    'minecraft:brown_terracotta': { hardness: 5600, name: 'Umber Brown Terracotta' },
    'minecraft:smooth_red_sandstone': { hardness: 5600, name: 'Umber Smooth Red Sandstone' },
    'minecraft:terracotta': { hardness: 5600, name: 'Umber Terracotta' },
    'minecraft:blue_stained_glass_pane': { hardness: 5200, name: 'Aquamarine Pane' },
    'minecraft:brown_stained_glass_pane': { hardness: 5200, name: 'Citrine Pane' },
    'minecraft:lime_stained_glass_pane': { hardness: 3000, name: 'Jade Pane' },
    'minecraft:black_stained_glass_pane': { hardness: 5200, name: 'Onyx Pane' },
    'minecraft:pink_stained_glass_pane': { hardness: 4800, name: 'Jasper Pane' },
    'minecraft:yellow_stained_glass_pane': { hardness: 3800, name: 'Topaz Pane' },
    'minecraft:orange_stained_glass_pane': { hardness: 3000, name: 'Amber Pane' },
    'minecraft:purple_stained_glass_pane': { hardness: 3000, name: 'Amethyst Pane' },
    'minecraft:green_stained_glass_pane': { hardness: 5200, name: 'Peridot Pane' },
    'minecraft:light_blue_stained_glass_pane': { hardness: 3000, name: 'Sapphire Pane' },
    'minecraft:red_stained_glass_pane': { hardness: 2300, name: 'Ruby Pane' },
    'minecraft:blue_stained_glass': { hardness: 5200, name: 'Aquamarine Block' },
    'minecraft:brown_stained_glass': { hardness: 5200, name: 'Citrine Block' },
    'minecraft:lime_stained_glass': { hardness: 3000, name: 'Jade Block' },
    'minecraft:black_stained_glass': { hardness: 5200, name: 'Onyx Block' },
    'minecraft:pink_stained_glass': { hardness: 4800, name: 'Jasper Block' },
    'minecraft:yellow_stained_glass': { hardness: 3800, name: 'Topaz Block' },
    'minecraft:orange_stained_glass': { hardness: 3000, name: 'Amber Block' },
    'minecraft:purple_stained_glass': { hardness: 3000, name: 'Amethyst Block' },
    'minecraft:green_stained_glass': { hardness: 5200, name: 'Peridot Block' },
    'minecraft:light_blue_stained_glass': { hardness: 3000, name: 'Sapphire Block' },
    'minecraft:red_stained_glass': { hardness: 2300, name: 'Ruby Block' },
    'minecraft:coal_block': { hardness: 600, name: 'Coal Block' },
    'minecraft:gold_block': { hardness: 600, name: 'Gold Block' },
    'minecraft:iron_block': { hardness: 600, name: 'Iron Block' },
    'minecraft:redstone_block': { hardness: 600, name: 'Redstone Block' },
    'minecraft:emerald_block': { hardness: 600, name: 'Emerald Block' },
    'minecraft:diamond_block': { hardness: 600, name: 'Diamond Block' },
    'minecraft:quartz_block': { hardness: 600, name: 'Quartz Block' },
};

function lookupBlock(registryName) {
    return registryName ? BLOCK_HARDNESS_DATA[registryName] || null : null;
}

const TOOL_PRIORITY_LIST = [
    { match: 'Gauntlet', priority: 5, fuel: true },
    { match: 'Drill', priority: 5, fuel: true },
    { match: 'Pickonimbus', priority: 3, fuel: false },
    { match: 'Eon Pickaxe', priority: 2, fuel: false },
    { match: 'Chrono Pickaxe', priority: 2, fuel: false },
    { match: 'Jungle Pickaxe', priority: 2, fuel: false },
    { match: 'Titanium Pickaxe', priority: 1, fuel: false },
    { match: 'Mithril Pickaxe', priority: 1, fuel: false },
];

function guardMiningWorker(active = () => true) {
    const generation = ChatTriggers.getScriptGeneration();
    return guardWorldCallback(() => ChatTriggers.isScriptGenerationCurrent(generation) && active());
}

class MiningStatsCollector {
    constructor() {
        this.stats = Utils.getConfigFile('miningstats.json') || {};
        this.activeCollection = null;
        this.checkedThisSession = false;
        this.statsFile = 'miningstats.json';
    }

    beginCollection(current) {
        if (!current()) return false;
        if (this.activeCollection && this.activeCollection()) {
            Chat.message('Already collecting stats. Wait a moment.');
            return false;
        }

        let toolData = ToolFinder.findBest();
        if (!toolData) {
            Chat.message('No mining tool found!');
            return false;
        }

        if (!current()) return false;
        this.activeCollection = current;
        try {
            Guis.setItemSlot(toolData.slot, () => this.activeCollection === current && current());
            Thread.sleep(500);
            if (!current()) return false;

            expectGui(/Stats & Equipment/i, current);
            ChatLib.command('stats');
            if (!this.waitForGui('Stats & Equipment', current)) return this.timeout(current);
            if (!this.waitForItem('Mining Stats', current)) return this.timeout(current);
            Thread.sleep(100);
            if (!current()) return false;
            const data = {};
            data.drill = this.getToolName(toolData);
            data.speed = this.extractNumericFromSlot(15, /Mining\s+Speed[:\s]*([\d,]+)/i);

            if (!current()) return false;
            expectGui(/Heart of the Mountain/i, current);
            ChatLib.command('hotm');
            if (!this.waitForGui('Heart of the Mountain', current)) return this.timeout(current);
            let hotmPage = this.waitForItem(['Tier 5', 'Tier 10'], current);
            if (!hotmPage || !current()) return this.timeout(current);
            if (hotmPage === 'Tier 10') {
                Guis.clickSlot(53, false, 'RIGHT');
                if (!this.waitForItem('Tier 5', current)) return this.timeout(current);
            }
            Thread.sleep(100);
            if (!current()) return false;

            data.cotm = this.extractNumericFromSlot(4, /Level[:\s]*(\d+)/i);
            data.professional = this.extractNumericFromSlot(12, /\+(\d+(\.\d+)?)/);

            let container = Player.getContainer();
            let activeMarker = 'minecraft:emerald_block';
            let ability = 'None';
            if (this.checkSlotForBlock(container, 29, activeMarker)) ability = 'SpeedBoost';
            else if (this.checkSlotForBlock(container, 33, activeMarker)) ability = 'Pickobulus';

            if (!current()) return false;
            Guis.clickSlot(8, false, 'RIGHT');
            if (!this.waitForItem('Tier 10', current)) return this.timeout(current);
            if (ability === 'None') {
                container = Player.getContainer();
                if (this.checkSlotForBlock(container, 1, activeMarker)) ability = 'GemstoneInfusion';
                else if (this.checkSlotForBlock(container, 7, activeMarker)) ability = 'SheerForce';
                else if (this.checkSlotForBlock(container, 37, activeMarker)) ability = 'AnomalousDesire';
                else if (this.checkSlotForBlock(container, 43, activeMarker)) ability = 'ManiacMiner';
            }
            data.ability = ability;

            data.strongarm = this.extractNumericFromSlot(21, /\+(\d+(\.\d+)?)/);
            data.coldres = this.extractNumericFromSlot(23, /\+(\d+(\.\d+)?)/);

            let explorerLevel = this.extractNumericFromSlot(42, /\+(\d+(\.\d+)?)/);
            data.maxge = Number.parseInt(explorerLevel) >= 96;

            if (!current()) return false;
            Guis.closeInv();
            this.finishCollection(data, current);
            return true;
        } catch (e) {
            if (!current()) return false;
            Chat.message('Error collecting stats: ' + e);
            console.error('V5 Caught error' + e + e.stack);
            return false;
        } finally {
            if (this.activeCollection === current) this.activeCollection = null;
        }
    }

    waitForGui(name, current, timeoutMs = 4000) {
        let waited = 0;
        while (waited < timeoutMs && current()) {
            const gui = Guis.guiName();
            if (gui && gui.includes(name)) return true;
            Thread.sleep(50);
            waited += 50;
        }
        return false;
    }

    waitForItem(itemName, current, timeoutMs = 4000) {
        let itemNames = Array.isArray(itemName) ? itemName : [itemName];
        let waited = 0;
        while (waited < timeoutMs && current()) {
            let inventory = Player.getContainer();
            let found = itemNames.find((name) => Guis.findFirst(inventory, name) != -1);
            if (found) return found;
            Thread.sleep(50);
            waited += 50;
        }
        return false;
    }

    timeout(current) {
        if (!current()) return false;
        Chat.message('Failed to get mining stats.');
        if (['Stats & Equipment', 'Heart of the Mountain'].includes(Guis.guiName())) Guis.closeInv();
        return false;
    }

    finishCollection(data, current) {
        let heldItem = Player.getHeldItem();
        if (heldItem) {
            let fullLore = heldItem.getLore().join(' ');
            let lapMatch = fullLore.match(/lapidary\s+(i{1,3}|iv|v)/i);

            if (lapMatch) {
                let levels = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
                let levelText = lapMatch[1].toUpperCase();
                let bonus = (levels[levelText] || 0) * 20;
                data.lapidary = bonus;
            }
        }

        if (current()) this.saveAndDisplay(data);
    }

    refreshIfNeeded(current) {
        if (!current()) return false;
        let toolData = ToolFinder.findBest();
        if (!toolData) return;

        let currentDrillName = this.getToolName(toolData);
        let storedDrillName = this.stats?.drill || null;

        if (storedDrillName !== currentDrillName) {
            return this.beginCollection(current);
        }

        if (!this.checkedThisSession) {
            return this.beginCollection(current);
        }

        return false;
    }

    saveAndDisplay(data) {
        let finalStats = {
            drill: data.drill || this.getCurrentHeldToolName(),
            speed: data.speed || 0,
            professional: data.professional || 0,
            lapidary: data.lapidary || 0,
            strongarm: data.strongarm || 0,
            ability: data.ability || 'None',
            coldres: data.coldres || 0,
            cotm: data.cotm || 0,
            maxge: data.maxge || false,
        };

        Utils.writeConfigFile(this.statsFile, finalStats);
        this.stats = finalStats;
        this.checkedThisSession = true;

        Chat.message('Drill: &e' + (finalStats.drill || 'Unknown'));
        Chat.message('Speed: &6' + finalStats.speed + ' Mining Speed');
        Chat.message('Lapidary: &6+' + finalStats.lapidary + ' Mining Speed');
        Chat.message('Professional: &6+' + finalStats.professional + ' Mining Speed');
        Chat.message('Strong Arm: &6+' + finalStats.strongarm + ' Mining Speed');
        Chat.message('Ability: &e' + finalStats.ability);
        Chat.message('Cold Resistance: &b' + finalStats.coldres);
        Chat.message('COTM Level: &e' + finalStats.cotm);
        Chat.message('Max Great Explorer: ' + (finalStats.maxge ? '&aYes' : '&cNo'));
    }

    extractNumericFromSlot(slot, pattern) {
        try {
            let container = Player.getContainer();
            let item = container?.getStackInSlot(slot);
            if (!item) return 0;

            if (item.type?.getRegistryName?.() === 'minecraft:coal') {
                return 0;
            }

            let lore = item.getLore();
            for (const line of lore) {
                let cleanLine = ChatLib.removeFormatting(String(line));
                let match = cleanLine.match(pattern);
                if (match) {
                    let value = match[1].replace(/,/g, '');
                    return value.includes('.') ? Number.parseFloat(value) : Number.parseInt(value);
                }
            }
        } catch (e) {
            console.error('V5 Caught error' + e + e.stack);
            return 0;
        }
        return 0;
    }

    checkSlotForBlock(container, slot, blockId) {
        let item = container?.getStackInSlot(slot);
        return item && item.type?.getRegistryName() === blockId;
    }

    getToolName(toolData) {
        return toolData?.item ? ChatLib.removeFormatting(toolData.item.getName()) : null;
    }

    getCurrentHeldToolName() {
        const heldItem = Player.getHeldItem();
        return heldItem ? ChatLib.removeFormatting(heldItem.getName()) : null;
    }

    getStoredStats() {
        return this.stats;
    }
}

const miningStatsCollector = new MiningStatsCollector();

v5Command('mining stats', () => {
    const current = guardMiningWorker();
    Executor.execute(() => miningStatsCollector.beginCollection(current));
});

class ToolFinder {
    static findBest(fuelOnly = false) {
        let inventory = Player.getInventory();
        if (!inventory) return null;

        let foundTools = [];

        for (var slot = 0; slot < 9; slot++) {
            let item = inventory.getStackInSlot(slot);
            if (!item) continue;

            let itemName = ChatLib.removeFormatting(item.getName());
            let toolInfo = this.matchTool(itemName);

            if (toolInfo && (!fuelOnly || toolInfo.fuel)) {
                let hasCheese = this.checkBlueCheese(item);
                foundTools.push({
                    item: item,
                    slot: slot,
                    priority: toolInfo.priority + (hasCheese ? 10 : 0),
                    needsFuel: toolInfo.fuel,
                    blueCheese: hasCheese,
                });
            }
        }

        if (foundTools.length === 0) return null;

        foundTools.sort(function (a, b) {
            return b.priority - a.priority;
        });

        return foundTools[0];
    }

    static matchTool(name) {
        return TOOL_PRIORITY_LIST.find((tool) => name.includes(tool.match)) || null;
    }

    static checkBlueCheese(item) {
        try {
            let lore = item.getLore();
            for (const line of lore) {
                let clean = ChatLib.removeFormatting(String(line));
                if (clean.includes('Blue Cheese')) {
                    return true;
                }
            }
        } catch (e) {
            console.error('V5 Caught error' + e + e.stack);
            return false;
        }
        return false;
    }
}

class SpeedCalculations {
    constructor(collector) {
        this.collector = collector;
        this.lastCalculated = null;
    }

    getBaseSpeed(area) {
        let stats = this.collector.getStoredStats();
        if (!stats || !stats.speed) {
            console.error('No stats saved!');
            return null;
        }

        let targetArea = area || Utils.area();
        let base = stats.speed;

        if (targetArea === 'Crystal Hollows' && stats.professional) {
            base = base + stats.professional;
        }

        const flowBonus = Flowstate.CurrentFlowstate();
        this.lastCalculated = base + flowBonus;

        return this.lastCalculated;
    }

    getSpeedWithColdPenalty() {
        let base = this.lastCalculated || this.getBaseSpeed();
        if (!base) return null;

        let stats = this.collector.getStoredStats();
        let resistance = stats?.coldres || 0;
        let currentCold = ScoreboardDebuffReader.readCold();

        let penalty = Math.max(0, currentCold - resistance);
        if (penalty === 0) return base;

        let reduction = Math.min(100, penalty / 2);
        return Math.round(base * (1 - reduction / 100));
    }
}

class MineTimeCalculations {
    constructor(collector) {
        this.collector = collector;
    }

    calculateTicks(position, speed, boosted) {
        if (!position || typeof position !== 'object') {
            return this.clamp(100);
        }

        const vec = Utils.convertToVector(position);
        const x = vec?.x();
        const y = vec?.y();
        const z = vec?.z();

        if (x == null || y == null || z == null) {
            return this.clamp(100);
        }

        let block = World.getBlockAt(x, y, z);
        if (!block || !block.type) {
            return this.clamp(100);
        }

        let blockName = block?.type?.getRegistryName();
        if (!blockName) {
            return this.clamp(100);
        }
        return this.calculateTicksForBlock(blockName, this.getEffectiveSpeed(speed, boosted));
    }

    getEffectiveSpeed(speed, boosted) {
        let effectiveSpeed = speed + Flowstate.CurrentFlowstate();

        if (boosted) {
            let stats = this.collector.getStoredStats();
            let multiplier = (stats?.cotm || 0) >= 2 ? 3.5 : 3.0;
            effectiveSpeed = effectiveSpeed * multiplier;
        }
        return effectiveSpeed;
    }

    calculateTicksForBlock(blockName, effectiveSpeed) {
        const data = BLOCK_HARDNESS_DATA[blockName];
        const hardness = data ? data.hardness : 20000;
        let rawTicks = (hardness * 30) / effectiveSpeed;
        return this.clamp(Math.round(rawTicks));
    }

    clamp(ticks) {
        return Math.max(4, ticks || 4);
    }
}

const DRILL_MECHANIC_LOCATION = [-7, 144, -19];
const REFUEL_UI_RETRY_DELAYS_MS = [3000, 5000, 10000];
const REFUEL_UI_FINAL_TIMEOUT_MS = 10000;
const REFUEL_TOOL_SYNC_MS = 3000;
const REFUEL_ITEMS = ['volta', 'oil barrel', 'biofuel', 'sunflower oil', 'goblin egg'];

class RefuelService {
    constructor() {
        this.guiStability = new GuiStability();
        this.npcRotationToken = 0;
        this.STATES = {
            IDLE: 0,
            FIND_ABIPHONE: 1,

            OPEN_PLAYER_INV_SWAP: 2,
            WAIT_PLAYER_INV_SWAP: 3,
            SWAP_ABIPHONE_1: 4,
            SWAP_ABIPHONE_2: 5,
            SWAP_ABIPHONE_3: 6,
            CLOSE_PLAYER_INV_SWAP: 7,

            OPEN_ABIPHONE: 8,
            SELECT_CONTACT: 9,
            CLICK_CONTACT: 10,
            WAIT_FOR_ANVIL: 11,
            WAIT_ANVIL_READY: 12,
            ADD_FUEL: 13,
            CONFIRM_FUEL: 14,
            TAKE_TOOL: 15,
            CLOSE: 16,
            FAIL_CLEANUP: 17,
            WALK_TO_MECHANIC: 18,
            ROTATE_TO_MECHANIC: 19,

            OPEN_PLAYER_INV_RESTORE: 20,
            WAIT_PLAYER_INV_RESTORE: 21,
            RESTORE_ABIPHONE_1: 22,
            RESTORE_ABIPHONE_2: 23,
            RESTORE_ABIPHONE_3: 24,
            CLOSE_PLAYER_INV_RESTORE: 25,
            RETURN_TOOL: 26,
            WAIT_TOOL_SYNC: 27,
        };

        this.reset();
        this.tickRegister = register('tick', () => {
            try {
                this.tick();
            } catch (error) {
                this.abort('Refueling error: ' + error);
            }
        }).unregister();
        register('worldUnload', () => {
            if (this.state !== this.STATES.IDLE) this.finalCallback(false);
        });
    }

    reset() {
        this.guiStability.reset();
        this.state = this.STATES.IDLE;
        this.waitTicks = 0;
        this.timeoutTicks = null;
        this.callback = null;
        this.cancel = null;
        this.currentRequest = null;
        this.contactSlot = -1;
        this.npcRotationPending = false;
        this.mechanicPath = null;
        this.abiphoneSlot = -1;
        this.abiphoneOpenAttempts = 0;
        this.abiphoneOpenRetryReadyAt = 0;
        this.anvilOpenAttempts = 0;
        this.anvilOpenRetryReadyAt = 0;
        this.anvilOpenSource = null;

        this.originalAbiphoneSlot = -1;
        this.targetHotbarSlot = -1;
        this.swapScreen = null;
        this.finalSuccess = false;
        this.allowNpc = true;
        this.toolSlot = null;
        this.expectedToolId = null;
        this.toolSyncUntil = 0;
        if (this.tickRegister) this.tickRegister.unregister();
    }

    setState(nextState, waitTicks = 0, timeoutTicks = null) {
        this.state = nextState;
        this.waitTicks = waitTicks;
        this.timeoutTicks = timeoutTicks;
        this.tickRegister.register();
    }

    refuel(callback, { allowNpc = true, toolSlot = null } = {}) {
        if (this.state !== this.STATES.IDLE) {
            Chat.message('Refuel already running!');
            if (callback) callback(false);
            return;
        }
        if (toolSlot !== null && (!Number.isInteger(toolSlot) || toolSlot < 0 || toolSlot > 8)) {
            if (callback) callback(false);
            return;
        }

        this.callback = callback && guardWorldCallback(callback);
        this.allowNpc = allowNpc;
        this.toolSlot = toolSlot;
        this.setState(this.STATES.FIND_ABIPHONE);
        const cancel = () => {
            if (this.cancel === cancel) this.abort('Refueling canceled.');
        };
        this.cancel = cancel;
        this.currentRequest = guardWorldCallback(() => this.cancel === cancel);
        return cancel;
    }

    getTool() {
        if (this.toolSlot === null) return ToolFinder.findBest(true);
        const item = Player.getInventory()?.getStackInSlot(this.toolSlot);
        if (!item || !ToolFinder.matchTool(ChatLib.removeFormatting(String(item.getName())))?.fuel) return null;
        if (this.expectedToolId && toolId(item) !== this.expectedToolId) return null;
        return { item, slot: this.toolSlot };
    }

    findFuelSlot() {
        const container = Player.getContainer();
        if (!container) return -1;
        // The anvil can display fuel icons above the player's 36 inventory slots.
        const start = container.getSize() - 36;
        const names = container
            .getItems()
            .slice(start)
            .map((item) => ChatLib.removeFormatting(String(item?.getName() ?? '')).toLowerCase());
        for (const fuel of REFUEL_ITEMS) {
            const index = names.findIndex((name) => name.includes(fuel));
            if (index !== -1) return start + index;
        }
        return -1;
    }

    tick() {
        if (this.state === this.STATES.IDLE) return;
        if (!this.currentRequest()) return this.finalCallback(false);
        if (this.state === this.STATES.WAIT_TOOL_SYNC) {
            if (Player.getPlayer() && this.getTool()) return this.finalCallback(true);
            if (Date.now() >= this.toolSyncUntil) this.finalCallback(false, this.toolSlot);
            return;
        }
        if (!Player.getPlayer()) return;
        const guiReady = this.guiStability.update();
        if (this.waitTicks > 0) {
            this.waitTicks--;
            return;
        }
        if (!guiReady) return;

        if (this.swapScreen && !this.swapScreen.equals(Client.currentGui.get())) {
            Chat.message('The inventory closed or changed while moving the Abiphone.');
            return this.finalCallback(false);
        }
        if ([this.STATES.SWAP_ABIPHONE_1, this.STATES.SWAP_ABIPHONE_2].includes(this.state) && protectedHotbarSlots().has(this.targetHotbarSlot)) {
            this.originalAbiphoneSlot = -1;
            return this.fail('Another macro needs the selected Abiphone slot.');
        }
        if (
            [this.STATES.WAIT_ANVIL_READY, this.STATES.ADD_FUEL, this.STATES.CONFIRM_FUEL, this.STATES.TAKE_TOOL, this.STATES.RETURN_TOOL].includes(
                this.state
            ) &&
            Guis.guiName() !== 'Drill Anvil'
        ) {
            if (this.state === this.STATES.WAIT_ANVIL_READY) {
                this.setState(this.STATES.WAIT_FOR_ANVIL);
            } else {
                this.fail('Drill Anvil was closed or replaced while refueling.');
            }
            return;
        }

        switch (this.state) {
            case this.STATES.FIND_ABIPHONE:
                const initialTool = this.getTool();
                if (!initialTool) return this.fail('No fuel-powered mining tool found.');
                this.toolSlot = initialTool.slot;
                this.expectedToolId = toolId(initialTool.item);
                const playerInv = Player.getInventory();

                let hotbarSlot = -1;
                for (let i = 0; i < 9; i++) {
                    const item = playerInv.getStackInSlot(i);
                    if (item && item.getName().includes('Abiphone')) {
                        hotbarSlot = i;
                        break;
                    }
                }

                if (hotbarSlot !== -1) {
                    this.abiphoneSlot = hotbarSlot;
                    Guis.setItemSlot(hotbarSlot, this.currentRequest);
                    this.setState(this.STATES.OPEN_ABIPHONE, 5);
                    return;
                }

                let foundSlot = -1;
                for (let i = 9; i < 36; i++) {
                    const item = playerInv.getStackInSlot(i);
                    if (item && item.getName().includes('Abiphone')) {
                        foundSlot = i;
                        break;
                    }
                }

                if (foundSlot !== -1) {
                    const targetSlot = findPhoneSlot(playerInv, [this.toolSlot], REFUEL_ITEMS);
                    if (targetSlot < 0) return this.fail('No free or unprotected hotbar slot is available for the Abiphone.');
                    this.originalAbiphoneSlot = foundSlot;
                    this.targetHotbarSlot = targetSlot;
                    this.abiphoneSlot = targetSlot;
                    this.setState(this.STATES.OPEN_PLAYER_INV_SWAP, 0);
                } else {
                    if (!this.allowNpc) return this.fail('Abiphone not found; NPC refueling is disabled.');
                    Chat.message('Abiphone not found. Walking to Drill Mechanic...');
                    this.setState(this.STATES.WALK_TO_MECHANIC);
                }
                break;

            case this.STATES.OPEN_PLAYER_INV_SWAP:
                this.swapScreen = openInventory(this.currentRequest);
                this.setState(this.STATES.WAIT_PLAYER_INV_SWAP, 5);
                break;

            case this.STATES.WAIT_PLAYER_INV_SWAP:
                if (Client.isInGui()) {
                    this.setState(this.STATES.SWAP_ABIPHONE_1, 5);
                } else {
                    this.setState(this.STATES.OPEN_PLAYER_INV_SWAP, 5);
                }
                break;

            case this.STATES.SWAP_ABIPHONE_1:
                Guis.clickSlot(this.originalAbiphoneSlot);
                this.setState(this.STATES.SWAP_ABIPHONE_2, 5);
                break;

            case this.STATES.SWAP_ABIPHONE_2:
                Guis.clickSlot(36 + this.targetHotbarSlot);
                this.setState(this.STATES.SWAP_ABIPHONE_3, 5);
                break;

            case this.STATES.SWAP_ABIPHONE_3:
                Guis.clickSlot(this.originalAbiphoneSlot);
                this.setState(this.STATES.CLOSE_PLAYER_INV_SWAP, 5);
                break;

            case this.STATES.CLOSE_PLAYER_INV_SWAP:
                this.swapScreen = null;
                if (!this.closeMenu()) return this.finalCallback(false);
                Guis.setItemSlot(this.targetHotbarSlot, this.currentRequest);
                this.setState(this.STATES.OPEN_ABIPHONE, 10);
                break;

            case this.STATES.OPEN_ABIPHONE:
                if (Client.isInGui()) {
                    if (!this.closeMenu()) return this.finalCallback(false);
                    this.waitTicks = 5;
                    break;
                }
                const abiphone = this.abiphoneSlot >= 0 ? Player.getInventory()?.getStackInSlot(this.abiphoneSlot) : null;
                if (this.abiphoneSlot < 0 || !abiphone?.getName()?.includes('Abiphone')) {
                    this.fail('The selected Abiphone is no longer available in the hotbar.');
                    return;
                }
                if (Player.getHeldItemIndex() !== this.abiphoneSlot) {
                    Guis.setItemSlot(this.abiphoneSlot, this.currentRequest);
                    this.waitTicks = 3;
                    break;
                }
                expectGui(/\bAbiphone\b/i, this.currentRequest);
                Client.rightClick();
                this.registerUiOpenAttempt('abiphone');
                this.setState(this.STATES.SELECT_CONTACT);
                break;

            case this.STATES.SELECT_CONTACT:
                if (!Guis.guiName()?.includes('Abiphone')) {
                    if (Date.now() < this.abiphoneOpenRetryReadyAt) break;

                    if (this.abiphoneOpenAttempts >= 4) {
                        this.fail(`Abiphone never opened after ${this.abiphoneOpenAttempts} attempts!`);
                        return;
                    }

                    this.setState(this.STATES.OPEN_ABIPHONE, 5);
                    break;
                }

                this.contactSlot = Guis.findFirst(Player.getContainer(), 'Jotraeline Greatforge');
                if (this.contactSlot === -1 || !Player.getContainer()?.getStackInSlot(this.contactSlot)) {
                    if (Date.now() < this.abiphoneOpenRetryReadyAt) break;
                    if (!this.allowNpc) {
                        this.fail('Jotraeline Greatforge contact not found; NPC refueling is disabled.');
                        return;
                    }

                    this.resetUiOpenRetry('abiphone');
                    if (!this.closeMenu()) return this.finalCallback(false);
                    Chat.message('Jotraeline Greatforge contact not found. Walking to Drill Mechanic...');
                    this.setState(this.STATES.WALK_TO_MECHANIC, 5);
                    break;
                }

                this.setState(this.STATES.CLICK_CONTACT, 5);
                break;

            case this.STATES.CLICK_CONTACT:
                if (!Guis.guiName()?.includes('Abiphone')) {
                    this.setState(this.STATES.SELECT_CONTACT);
                    break;
                }

                this.contactSlot = Guis.findFirst(Player.getContainer(), 'Jotraeline Greatforge');
                if (this.contactSlot === -1 || !Player.getContainer()?.getStackInSlot(this.contactSlot)) {
                    this.setState(this.STATES.SELECT_CONTACT);
                    break;
                }

                expectGui(/^Drill Anvil$/i, this.currentRequest);
                if (!Guis.clickSlot(this.contactSlot, false, 'LEFT')) break;
                this.resetUiOpenRetry('abiphone');
                this.anvilOpenSource = 'abiphone';
                this.registerUiOpenAttempt('anvil');
                this.setState(this.STATES.WAIT_FOR_ANVIL);
                break;

            case this.STATES.WAIT_FOR_ANVIL:
                if (Guis.guiName() === 'Drill Anvil') {
                    this.setState(this.STATES.WAIT_ANVIL_READY, 20);
                    break;
                }

                if (Date.now() < this.anvilOpenRetryReadyAt) break;
                if (this.anvilOpenAttempts >= 4) {
                    this.fail(`Drill Anvil never opened after ${this.anvilOpenAttempts} attempts!`);
                    return;
                }

                if (this.anvilOpenSource === 'abiphone') {
                    if (!Guis.guiName()?.includes('Abiphone')) {
                        this.setState(this.STATES.OPEN_ABIPHONE, 5);
                    } else {
                        this.setState(this.STATES.CLICK_CONTACT, 5);
                    }
                    break;
                }

                this.setState(this.STATES.WALK_TO_MECHANIC, 5);
                break;

            case this.STATES.WAIT_ANVIL_READY:
                let tool = this.getTool();
                if (!tool) return this.fail('No drill found!');
                if (!Player.getPlayer().containerMenu.getCarried().isEmpty()) return this.finish(false);
                if (this.findFuelSlot() < 0) return this.fail('No fuel detected!');
                if (!Guis.clickSlot(Player.getContainer().getSize() - 9 + tool.slot, true)) return this.fail('Could not insert the drill.');
                this.resetUiOpenRetry('anvil');
                this.guiStability.reset();
                this.setState(this.STATES.ADD_FUEL, 10);
                break;

            case this.STATES.ADD_FUEL:
                const fuelSlot = this.findFuelSlot();
                if (fuelSlot < 0 || !Guis.clickSlot(fuelSlot, true)) {
                    Chat.message('No fuel detected!');
                    this.setState(this.STATES.FAIL_CLEANUP, 10);
                    return;
                }
                this.guiStability.reset();
                this.setState(this.STATES.CONFIRM_FUEL, 10);
                break;

            case this.STATES.CONFIRM_FUEL:
                Guis.clickSlot(22, false);
                this.guiStability.reset();
                this.setState(this.STATES.TAKE_TOOL, 10);
                break;

            case this.STATES.TAKE_TOOL:
                if (!Player.getPlayer().containerMenu.getCarried().isEmpty()) return this.finish(false);
                if (!Guis.clickSlot(13)) return this.fail('Could not take the refueled tool.');
                this.toolSyncUntil = Date.now() + REFUEL_TOOL_SYNC_MS;
                this.guiStability.reset();
                this.setState(this.STATES.RETURN_TOOL, 10);
                break;

            case this.STATES.RETURN_TOOL:
                const carried = Player.getPlayer().containerMenu.getCarried();
                if (!carried.isEmpty() && toolId(Item.fromMC(carried)) === this.expectedToolId && !Player.getInventory().getStackInSlot(this.toolSlot)) {
                    if (!Guis.clickSlot(Player.getContainer().getSize() - 9 + this.toolSlot)) return this.fail('Could not return the refueled tool.');
                    this.toolSyncUntil = Date.now() + REFUEL_TOOL_SYNC_MS;
                } else if (!carried.isEmpty() || !this.getTool()) {
                    if (Date.now() < this.toolSyncUntil) return;
                    if (!carried.isEmpty()) return this.finish(false);
                }
                this.guiStability.reset();
                this.setState(this.STATES.CLOSE, 10);
                break;

            case this.STATES.CLOSE:
                if (!Player.getPlayer().containerMenu.getCarried().isEmpty() && Date.now() < this.toolSyncUntil) return;
                this.finish(true);
                break;

            case this.STATES.FAIL_CLEANUP:
                this.finish(false);
                break;

            case this.STATES.WALK_TO_MECHANIC:
                if (Client.isInGui()) {
                    if (!this.closeMenu()) return this.finalCallback(false);
                    this.waitTicks = 5;
                    break;
                }
                const dx = Player.getX() - DRILL_MECHANIC_LOCATION[0];
                const dy = Player.getY() - DRILL_MECHANIC_LOCATION[1];
                const dz = Player.getZ() - DRILL_MECHANIC_LOCATION[2];
                const distSq = dx * dx + dy * dy + dz * dz;

                if (distSq < 12.25) {
                    Pathfinder.resetPath();
                    this.mechanicPath = null;
                    this.setState(this.STATES.ROTATE_TO_MECHANIC);
                    return;
                }

                if (!this.mechanicPath) {
                    const path = (this.mechanicPath = {});
                    Pathfinder.findPath([DRILL_MECHANIC_LOCATION], (success) => {
                        if (this.mechanicPath !== path || this.state !== this.STATES.WALK_TO_MECHANIC || !this.currentRequest()) return;
                        this.mechanicPath = null;
                        if (!success) {
                            this.fail('Failed to path to Drill Mechanic.');
                        }
                    });
                }
                break;

            case this.STATES.ROTATE_TO_MECHANIC:
                if (Client.isInGui()) {
                    if (!this.closeMenu()) return this.finalCallback(false);
                    this.waitTicks = 5;
                    break;
                }
                const mechanicDx = Player.getX() - DRILL_MECHANIC_LOCATION[0];
                const mechanicDy = Player.getY() - DRILL_MECHANIC_LOCATION[1];
                const mechanicDz = Player.getZ() - DRILL_MECHANIC_LOCATION[2];
                if (mechanicDx * mechanicDx + mechanicDy * mechanicDy + mechanicDz * mechanicDz >= 12.25) {
                    this.setState(this.STATES.WALK_TO_MECHANIC);
                    break;
                }

                const mechanicHead = [DRILL_MECHANIC_LOCATION[0] + 0.5, DRILL_MECHANIC_LOCATION[1] + 2.2, DRILL_MECHANIC_LOCATION[2] + 0.5];

                if (!this.npcRotationPending && !Rotations.active) {
                    const token = ++this.npcRotationToken;
                    const onCancel = () => {
                        if (this.npcRotationToken === token) this.npcRotationPending = false;
                    };
                    if (!Rotations.lookAtVector(mechanicHead, { onCancel })) break;
                    this.npcRotationPending = true;
                    Rotations.onComplete(() => {
                        if (!this.npcRotationPending || this.npcRotationToken !== token || !this.currentRequest()) return;
                        this.npcRotationPending = false;
                        if (this.state !== this.STATES.ROTATE_TO_MECHANIC || !this.guiStability.update() || Client.isInGui()) return;
                        expectGui(/^Drill Anvil$/i, this.currentRequest);
                        Client.rightClick();
                        this.anvilOpenSource = 'npc';
                        this.registerUiOpenAttempt('anvil');
                        this.setState(this.STATES.WAIT_FOR_ANVIL, 10);
                    });
                }
                break;

            case this.STATES.OPEN_PLAYER_INV_RESTORE:
                this.swapScreen = openInventory(this.currentRequest);
                this.setState(this.STATES.WAIT_PLAYER_INV_RESTORE, 5);
                break;

            case this.STATES.WAIT_PLAYER_INV_RESTORE:
                if (Client.isInGui()) {
                    this.setState(this.STATES.RESTORE_ABIPHONE_1, 5);
                } else {
                    this.setState(this.STATES.OPEN_PLAYER_INV_RESTORE, 5);
                }
                break;

            case this.STATES.RESTORE_ABIPHONE_1:
                Guis.clickSlot(this.originalAbiphoneSlot);
                this.setState(this.STATES.RESTORE_ABIPHONE_2, 5);
                break;

            case this.STATES.RESTORE_ABIPHONE_2:
                Guis.clickSlot(36 + this.targetHotbarSlot);
                this.setState(this.STATES.RESTORE_ABIPHONE_3, 5);
                break;

            case this.STATES.RESTORE_ABIPHONE_3:
                Guis.clickSlot(this.originalAbiphoneSlot);
                this.setState(this.STATES.CLOSE_PLAYER_INV_RESTORE, 5);
                break;

            case this.STATES.CLOSE_PLAYER_INV_RESTORE:
                this.swapScreen = null;
                this.originalAbiphoneSlot = -1;
                this.finish(this.finalSuccess);
                break;
        }
    }

    registerUiOpenAttempt(type) {
        this.guiStability.reset();
        const now = Date.now();
        if (type === 'abiphone') {
            this.abiphoneOpenAttempts++;
            this.abiphoneOpenRetryReadyAt =
                now + (this.abiphoneOpenAttempts >= 4 ? REFUEL_UI_FINAL_TIMEOUT_MS : REFUEL_UI_RETRY_DELAYS_MS[this.abiphoneOpenAttempts - 1]);
            return;
        }

        this.anvilOpenAttempts++;
        this.anvilOpenRetryReadyAt = now + (this.anvilOpenAttempts >= 4 ? REFUEL_UI_FINAL_TIMEOUT_MS : REFUEL_UI_RETRY_DELAYS_MS[this.anvilOpenAttempts - 1]);
    }

    resetUiOpenRetry(type) {
        if (type === 'abiphone') {
            this.abiphoneOpenAttempts = 0;
            this.abiphoneOpenRetryReadyAt = 0;
            return;
        }

        this.anvilOpenAttempts = 0;
        this.anvilOpenRetryReadyAt = 0;
        this.anvilOpenSource = null;
    }

    fail(message) {
        if (message) Chat.message(message);
        this.finish(false);
    }

    closeMenu() {
        const player = Player.getPlayer();
        if (player && !player.containerMenu.getCarried().isEmpty()) {
            Chat.message('Refueling stopped. Place the item on your cursor in a free slot before closing the menu.');
            return false;
        }
        Guis.closeInv();
        return true;
    }

    finish(success) {
        if (!this.closeMenu()) return this.finalCallback(false);
        if (this.originalAbiphoneSlot !== -1) {
            this.finalSuccess = success;
            this.setState(this.STATES.OPEN_PLAYER_INV_RESTORE, 10);
        } else if (success) {
            this.toolSyncUntil = Date.now() + REFUEL_TOOL_SYNC_MS;
            expectToolSync(this.toolSlot, this.toolSyncUntil, this.currentRequest);
            this.setState(this.STATES.WAIT_TOOL_SYNC);
        } else {
            this.finalCallback(false);
        }
    }

    finalCallback(success, missingSlot = null) {
        const cb = this.callback;
        if (this.mechanicPath) Pathfinder.resetPath();
        if (this.npcRotationPending) Rotations.stop();
        this.reset();
        if (cb) cb(success, missingSlot);
    }

    abort(message) {
        if (this.state === this.STATES.IDLE) return;
        Chat.message(message);
        try {
            if (this.state !== this.STATES.WAIT_TOOL_SYNC) this.closeMenu();
        } finally {
            this.finalCallback(false);
        }
    }
}

class ExplorerUpgrade {
    constructor(collector) {
        this.collector = collector;
    }

    upgrade(callback) {
        if (this.activeUpgrade && this.activeUpgrade()) return Chat.message('Great Explorer upgrade already running!');
        const current = guardMiningWorker(() => this.activeUpgrade === current);
        this.activeUpgrade = current;

        const t = new Thread(() => {
            if (!current()) return;
            let chatWatcher;
            try {
                let stats = this.collector.getStoredStats();

                if (stats?.maxge) {
                    Chat.message('Great Explorer already maxed!');
                    return callback(true);
                }

                if (stats?.maxge === undefined) {
                    Chat.message('Run /getminingstats first!');
                    return callback(false);
                }

                let failure;
                chatWatcher = register('chat', function (event) {
                    if (!current() || failure) return;
                    let msg = event.message.getString();
                    if (msg.includes('You must first unlock')) failure = "great explorer can't be unlocked!";
                    if (msg.includes("You don't have enough Gemstone Powder!")) failure = 'insufficient powder!';
                });

                if (!current()) return;
                expectGui(/Heart of the Mountain/i, current);
                ChatLib.command('hotm');
                Thread.sleep(1000);
                if (!current()) return;

                if (Guis.guiName() !== 'Heart of the Mountain') {
                    Chat.message('HOTM failed to open!');
                    return callback(false);
                }

                if (!failure) Guis.clickSlot(8, false, 'RIGHT');
                Thread.sleep(1000);

                while (current() && !failure && Guis.guiName() === 'Heart of the Mountain') {
                    Thread.sleep(500);
                    if (!current() || failure || Guis.guiName() !== 'Heart of the Mountain') break;

                    let slot = Player.getContainer()?.getStackInSlot(42);
                    if (!slot) continue;

                    let nbtString = slot.getNBT().toString();

                    if (nbtString.includes('item.minecraft.coal')) {
                        Guis.clickSlot(42, false);
                    } else if (nbtString.includes('item.minecraft.emerald')) {
                        Guis.clickSlot(42, true);
                    } else {
                        break;
                    }
                }

                if (!current()) return;
                if (failure) {
                    Chat.message(failure);
                    if (Guis.guiName() === 'Heart of the Mountain') Guis.closeInv();
                }
                callback(!failure);
            } finally {
                if (chatWatcher) chatWatcher.unregister();
                if (this.activeUpgrade === current) this.activeUpgrade = null;
            }
        });
        t.setDaemon(true);
        t.start();
    }
}

class ScoreboardDebuffReader {
    static readCold() {
        return this.readDebuff('❄');
    }

    static readHeat() {
        return this.readDebuff('♨');
    }

    static readDebuff(symbol) {
        let lines = Scoreboard.getLines();

        for (const line of lines) {
            let lineText = String(line);
            if (lineText.includes(symbol)) {
                let clean = ChatLib.removeFormatting(lineText);
                let pattern = new RegExp('(\\d+(?:\\.\\d+)?)\\s*' + symbol);
                let match = clean.match(pattern);

                if (match) {
                    return Number.parseFloat(match[1]);
                }
            }
        }

        return 0;
    }
}

class CommissionParser {
    static parseTab() {
        return TabListUtils.readCommissions();
    }

    static parseGui(container, isKnownCommission) {
        try {
            if (!container) return [];

            let commissions = [];
            for (let i = 9; i < 17; i++) {
                const stack = container.getStackInSlot(i);
                if (!stack) continue;

                const parsed = this.parseGuiCommissionStack(stack, isKnownCommission);
                if (!parsed) continue;
                commissions.push(parsed);
            }

            return commissions;
        } catch (e) {
            console.error('V5 Caught error' + e + e.stack);
            return [];
        }
    }

    static parseGuiCommissionStack(stack, isKnownCommission) {
        const name = ChatLib.removeFormatting(stack.getName());
        if (!name.startsWith('Commission #')) return null;

        const lore = stack.getLore();
        if (!lore || lore.length === 0) return null;

        let realName = null;

        if (typeof isKnownCommission === 'function') {
            realName = lore.map((line) => ChatLib.removeFormatting(String(line)).trim()).find((line) => line && isKnownCommission(line)) || null;
        }

        if (!realName && lore.length > 4) {
            const potentialName = ChatLib.removeFormatting(String(lore[4])).trim();
            if (potentialName.length > 0 && potentialName !== 'Rewards' && potentialName !== 'Progress') {
                realName = potentialName;
            }
        }

        if (!realName) return null;

        let progress = 0;

        if (lore.some((line) => String(line).includes('COMPLETED'))) {
            progress = 1;
        } else {
            for (const line of lore) {
                const clean = ChatLib.removeFormatting(String(line)).trim();
                if (!clean.endsWith('%')) continue;
                const match = clean.match(/([\d.]+)%$/);
                if (!match) continue;
                progress = Number.parseFloat(match[1]) / 100;
                break;
            }
        }

        return { name: realName, progress: progress };
    }
}

class BlockUtils {
    static setToAir(pos) {
        if (!pos) return;
        try {
            const vec = Utils.convertToVector(pos);
            const x = vec?.x();
            const y = vec?.y();
            const z = vec?.z();

            if (x == null || y == null || z == null) return;

            let blockPos = new BP(x, y, z);
            Client.getMinecraft().level.setBlockAndUpdate(blockPos, Blocks.AIR.defaultBlockState());
        } catch (e) {
            Chat.message('error setting ghost block');
            console.error('V5 Caught error' + e + e.stack);
        }
    }
}

const speedCalc = new SpeedCalculations(miningStatsCollector);
const timeCalc = new MineTimeCalculations(miningStatsCollector);
const refueler = new RefuelService();
const explorer = new ExplorerUpgrade(miningStatsCollector);

v5Command('mining refuel', () => {
    refueler.refuel((success) => {
        if (success) {
            Chat.message('Refueling completed');
        } else {
            Chat.message('Refueling failed');
        }
    });
});

export const MiningUtils = {
    getMiningSpeed: function (area) {
        return speedCalc.getBaseSpeed(area);
    },
    getSpeedWithCold: function () {
        return speedCalc.getSpeedWithColdPenalty();
    },
    getMineTime: function (pos, speed, boost) {
        return timeCalc.calculateTicks(pos, speed, boost);
    },
    getEffectiveMiningSpeed: function (speed, boost) {
        return timeCalc.getEffectiveSpeed(speed, boost);
    },
    getMineTimeForBlock: function (registryName, effectiveSpeed) {
        return timeCalc.calculateTicksForBlock(registryName, effectiveSpeed);
    },
    getBlockInfo: function (registryName) {
        return lookupBlock(registryName);
    },
    hasMaxGreatExplorer: function () {
        return miningStatsCollector.getStoredStats()?.maxge === true;
    },
    refreshMiningStatsIfNeeded: function (callback = null, active) {
        const current = guardMiningWorker(active);
        Executor.execute(() => {
            const refreshed = miningStatsCollector.refreshIfNeeded(current);
            if (callback && current())
                Client.scheduleTask(0, () => {
                    if (current()) callback(refreshed);
                });
        });
    },
    isMiningTool: function (item) {
        // Use the same item-name whitelist as Mining Bot's best-tool detection.
        return !!(item && ToolFinder.matchTool(ChatLib.removeFormatting(String(item.getName()))));
    },
    getDrills: function () {
        let bestTool = ToolFinder.findBest();
        if (!bestTool) {
            return { blueCheese: null, drill: null };
        }
        return {
            blueCheese: bestTool.blueCheese ? bestTool : null,
            drill: bestTool,
        };
    },
    doRefueling: function (isComm, callback, options = {}) {
        return refueler.refuel(callback, options);
    },
    MaxGreatExplorer: function (callback) {
        explorer.upgrade(callback);
    },
    inCamp: function () {
        return Player.getZ() > 185 && Utils.area() === 'Dwarven Mines';
    },
    getDebuff: function (type) {
        return type.toLowerCase() === 'cold' ? ScoreboardDebuffReader.readCold() : ScoreboardDebuffReader.readHeat();
    },
    GhostBlock: function (pos) {
        BlockUtils.setToAir(pos);
    },
    readCommissions: function () {
        return CommissionParser.parseTab();
    },
    readCommissionsFromGui: function (container, isKnownCommission) {
        return CommissionParser.parseGui(container, isKnownCommission);
    },
};

v5Command('mining maxge', () => {
    MiningUtils.MaxGreatExplorer((success) => {
        if (success) {
            Chat.message('Great Explorer upgrade completed');
        } else {
            Chat.message('Great Explorer upgrade failed');
        }
    });
});

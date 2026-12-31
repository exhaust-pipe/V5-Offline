import { ModuleBase } from '../../utils/ModuleBase';
import { DataComponents } from '../../utils/Constants';
import { clickMenuSlot, clickSlot, closeInventory, openMenu, recordMenuProgress, useItem } from '../../utils/player/Actions';

const SLOTS = {
    CHRONOMATRON: 29,
    ULTRASEQUENCER: 33,
    SUPERPAIRS: 22,
    RENEW: 31,
    CONTROL: 49,
    BOTTLE_MENU: 50,
    GRAND_BOTTLE: 12,
    TITANIC_BOTTLE: 14,
};

const STATES = {
    WAITING: 0,
    DECIDING: 1,
    ULTRASEQUENCER: 2,
    CHRONOMATRON: 3,
    SUPERPAIRS: 4,
    EXPERIMENT_OVER: 5,
    REOPENING: 6,
    BUYING_XP: 7,
    SUPERPAIRS_REWARDS: 8,
};

class AutoExperiments extends ModuleBase {
    constructor() {
        super({
            name: 'Auto Experiments',
            subcategory: 'Skills',
            description: 'Automatically do Chronomatron, Ultrasequencer, and Superpairs experiments.',
            tooltip: 'Automatically does the experiments',
        });

        this.actionDelay = 250;
        this.serumCountValue = 0;
        this.dailyRenewalLimit = 0;
        this.getMaxXpEnabled = false;
        this.automaticSuperpairs = true;
        this.ignoreEnchantingXp = false;
        this.maxEnchanting = false;

        this.ultrasequencerOrder = new Map();
        this.chronomatronOrder = [];
        this.ultraPatternCaptured = false;
        this.clicks = 0;
        this.lastSlot49Item = null;
        this.lastClickTime = 0;
        this.reopeningStarted = false;
        this.buyXpTargetLevel = 0;
        this.boughtXP = false;
        this.pendingRenewalCount = null;
        this.state = STATES.WAITING;
        this.superpairsRewardsClaimed = false;
        this.superpairsCards = new Map();
        this.superpairsPendingSlot = null;
        this.superpairsCurrentKey = null;

        this.on('tick', () => this.onTick());
        this.on('worldUnload', () => this.reset());
        this.on('guiClosed', () => (this.pendingRenewalCount = null));

        this.addSlider(
            'Action Delay (ms)',
            50,
            500,
            250,
            (v) => (this.actionDelay = v),
            'Delay in milliseconds between experiment clicks and table reopen steps.'
        );
        this.addSlider('Serum Count', 0, 3, 0, (v) => (this.serumCountValue = Math.floor(v)), 'Consumed Metaphysical Serum count.');
        this.addSlider(
            'Daily Renewal Limit',
            0,
            3,
            0,
            (v) => (this.dailyRenewalLimit = Math.floor(v)),
            'Maximum renewals per day, including manual renewals. Set to 0 to disable automatic renewals.'
        );
        this.addToggle('Get Max XP', (v) => (this.getMaxXpEnabled = v), 'Solve Chronomatron to 15 and Ultrasequencer to 20 for max XP.');
        let ignoreEnchantingXpToggle;
        this.addToggle(
            'Automatic Superpairs',
            (v) => {
                this.automaticSuperpairs = v;
                ignoreEnchantingXpToggle.visible = v;
            },
            'Automatically play and claim Superpairs.',
            true
        );
        ignoreEnchantingXpToggle = this.addToggle(
            'Ignore Enchanting XP',
            (v) => (this.ignoreEnchantingXp = v),
            'Do not intentionally match Enchanting XP cards in Superpairs.'
        );
    }

    onTick() {
        if (this.state === STATES.REOPENING) return this.handleReopening();

        const container = Player.getContainer();
        if (!container) return;

        const containerName = ChatLib.removeFormatting(String(container.getName()));
        if (!containerName) return;

        this.detectState(containerName);
        if (this.state === STATES.WAITING) return;

        const items = container.getItems();
        if (!items) return;

        switch (this.state) {
            case STATES.EXPERIMENT_OVER:
                this.message('&aExperiment completed! Claiming...');
                this.startReopenSequence();
                break;
            case STATES.DECIDING:
                this.handleDeciding(items, containerName);
                break;
            case STATES.ULTRASEQUENCER:
                this.handleUltrasequencer(items);
                break;
            case STATES.CHRONOMATRON:
                this.handleChronomatron(items);
                break;
            case STATES.BUYING_XP:
                this.handleBuyingXp(items);
                break;
            case STATES.SUPERPAIRS:
                if (this.automaticSuperpairs) this.handleSuperpairs(items);
                break;
            case STATES.SUPERPAIRS_REWARDS:
                if (this.automaticSuperpairs) this.handleSuperpairsRewards(items);
                break;
        }
    }

    detectState(name) {
        let newState = STATES.WAITING;

        if (name === 'Experiment Over') newState = STATES.EXPERIMENT_OVER;
        else if (name.startsWith('Chronomatron (')) newState = STATES.CHRONOMATRON;
        else if (name.startsWith('Ultrasequencer (')) newState = STATES.ULTRASEQUENCER;
        else if (name.startsWith('Superpairs (')) newState = STATES.SUPERPAIRS;
        else if (name === 'Superpairs Rewards') newState = STATES.SUPERPAIRS_REWARDS;
        else if (name === 'Bottles of Enchanting') newState = STATES.BUYING_XP;
        else if (name === 'Experimentation Table' || name.endsWith('Stakes')) newState = STATES.DECIDING;

        if (newState === this.state) return;

        this.state = newState;
        this.lastClickTime = Date.now();

        switch (newState) {
            case STATES.CHRONOMATRON:
                this.chronomatronOrder = [];
                this.clicks = 0;
                break;
            case STATES.ULTRASEQUENCER:
                this.ultraPatternCaptured = false;
                this.ultrasequencerOrder.clear();
                this.pendingDyeSlot = null;
                this.clicks = 0;
                this.lastSlot49Item = null;
                break;
            case STATES.SUPERPAIRS:
                this.superpairsCards.clear();
                this.superpairsPendingSlot = null;
                this.superpairsCurrentKey = null;
                break;
            case STATES.DECIDING:
                this.lastSlot49Item = null;
                break;
            case STATES.BUYING_XP:
                this.lastXpLevel = null;
                break;
        }
    }

    handleDeciding(items, containerName) {
        if (!this.canClick()) return;

        if (this.renewRequired(items)) return this.renewExperiments(items);

        if (this.buyXpTargetLevel > 0) return this._clickSlot(SLOTS.BOTTLE_MENU);

        if (this.onCooldown(items[SLOTS.SUPERPAIRS])) return this.finishExperiments('Experiments complete');

        if (this.isStakeSelection('Chronomatron', containerName)) return this.selectHighestStake(items, [24, 23, 22, 21, 20]);
        if (this.isStakeSelection('Ultrasequencer', containerName)) return this.selectHighestStake(items, [23, 22, 21]);
        if (this.isStakeSelection('Superpairs', containerName)) return this.automaticSuperpairs && this.selectSuperpairsStake(items);

        if (!this.isCompleted(items[21])) return this._clickSlot(SLOTS.CHRONOMATRON);
        if (!this.isCompleted(items[23])) return this._clickSlot(SLOTS.ULTRASEQUENCER);

        if (!this.automaticSuperpairs) return;

        this._clickSlot(SLOTS.SUPERPAIRS);
        this.message('Superpairs ready');
    }

    handleUltrasequencer(items) {
        const maxDepth = this.getMaxDepth(7, 9, 20);
        const control = this.getControlState(items);
        if (!control) return;

        if (control.isGlow && !this.ultraPatternCaptured && items[44]) {
            this.captureUltrasequencerOrder(items);
            this.ultraPatternCaptured = true;
            this.pendingDyeSlot = null;
            this.clicks = 0;
            if (this.ultrasequencerOrder.size > maxDepth) {
                openMenu(this, /^Experiment Over$/, closeInventory);
            }
        }

        if (control.isClock && this.pendingDyeSlot !== null && this.isDye(items[this.pendingDyeSlot])) {
            this.pendingDyeSlot = null;
            recordMenuProgress(this);
        }
        if (control.isClock && this.ultraPatternCaptured && this.canClick() && this.ultrasequencerOrder.has(this.clicks)) {
            const slot = this.ultrasequencerOrder.get(this.clicks);
            const hidden = !this.isDye(items[slot]);
            if (this._clickSlot(slot)) {
                this.pendingDyeSlot = hidden ? slot : null;
                this.clicks++;
            }
        }

        if (control.isGlow && control.wasClockLastFrame) this.ultraPatternCaptured = false;

        this.lastSlot49Item = control.name;
    }

    handleChronomatron(items) {
        const maxDepth = this.getMaxDepth(9, 12, 15);
        const control = this.getControlState(items);
        if (!control) return;

        const guiRound = this.getChronomatronRound(items);
        const expectedLen = Math.min(maxDepth, guiRound || this.chronomatronOrder.length + 1);

        if (guiRound && guiRound - 1 === maxDepth) {
            openMenu(this, /^Experiment Over$/, closeInventory);
        }

        if (control.isClock && this.chronomatronOrder.length < expectedLen) {
            this.clicks = 0;
            for (let i = 9; i <= 44; i++) {
                const item = items[i];
                if (item) {
                    const mc = item.toMC();
                    if (mc && mc.hasFoil()) {
                        this.chronomatronOrder.push(i);
                        break;
                    }
                }
            }
        } else if (control.isClock && this.chronomatronOrder.length > this.clicks && this.canClick()) {
            if (this._clickSlot(this.chronomatronOrder[this.clicks], 'LEFT')) this.clicks++;
        }

        if (control.isGlow && this.clicks >= this.chronomatronOrder.length && this.chronomatronOrder.length > 0) {
            this.clicks = 0;
        }

        this.lastSlot49Item = control.name;
    }

    handleSuperpairs(items) {
        if (ChatLib.removeFormatting(items[4]?.getName() ?? '') === 'Remaining Clicks: 0') {
            return openMenu(this, /^Superpairs Rewards$/, closeInventory);
        }

        // Read the backing inventory: SkyHanni replaces getItem() results with remembered cards.
        const slots = Client.getMinecraft().player.containerMenu.slots;
        items = items.slice();
        for (let slot = 9; slot <= 44; slot++) {
            const inventorySlot = slots.get(slot);
            items[slot] = Item.fromMC(inventorySlot.container.getItems().get(inventorySlot.getContainerSlot()));
        }

        const proceedSlot = items.findIndex(
            (item, slot) => slot >= 9 && slot <= 44 && this.getLoreLines(item).some((line) => line.includes('Click any to proceed!'))
        );
        if (proceedSlot !== -1) {
            if (Date.now() - this.lastClickTime >= Math.max(this.actionDelay, 1000)) this._clickSlot(proceedSlot, 'MIDDLE', /^Superpairs Rewards$/);
            return;
        }

        if (this.superpairsPendingSlot !== null) {
            const item = items[this.superpairsPendingSlot];
            if (!item || this.isSuperpairsHidden(item)) {
                if (item && ChatLib.removeFormatting(item.getName()) !== '?' && Date.now() - this.lastClickTime >= Math.max(this.actionDelay, 1000)) {
                    this._clickSlot(this.superpairsPendingSlot);
                }
                return;
            }

            const powerup = this.isSuperpairsPowerup(item);
            const ignored = powerup || (this.ignoreEnchantingXp && ChatLib.removeFormatting(item.getName()).includes('Enchanting Exp'));
            const key = ignored ? null : this.getSuperpairsKey(item);
            if (!powerup) this.superpairsCurrentKey = key;
            this.superpairsCards.set(this.superpairsPendingSlot, key);
            this.superpairsPendingSlot = null;
            recordMenuProgress(this);
        }

        if (!this.canClick() || items.slice(9, 45).some((item) => ChatLib.removeFormatting(item?.getName() ?? '') === '?')) return;

        const hiddenSlots = [];
        const knownByKey = new Map();
        let knownPairSlot = null;

        for (let slot = 9; slot <= 44; slot++) {
            if (slot === this.superpairsPendingSlot || !this.isSuperpairsHidden(items[slot])) continue;
            hiddenSlots.push(slot);

            const key = this.superpairsCards.get(slot);
            if (!key) continue;
            if (knownByKey.has(key) && knownPairSlot === null) knownPairSlot = slot;
            else knownByKey.set(key, slot);
        }

        const choosingSecondCard = hiddenSlots.some((slot) => ChatLib.removeFormatting(items[slot].getName()) === 'Click a second button!');
        let nextSlot = choosingSecondCard ? null : knownPairSlot;
        if (choosingSecondCard && this.superpairsCurrentKey && knownByKey.has(this.superpairsCurrentKey)) {
            nextSlot = knownByKey.get(this.superpairsCurrentKey);
        }

        if (nextSlot === null) nextSlot = hiddenSlots.find((slot) => !this.superpairsCards.has(slot));
        if (nextSlot === undefined || nextSlot === null) nextSlot = hiddenSlots[0];

        if (nextSlot !== undefined && this._clickSlot(nextSlot)) this.superpairsPendingSlot = nextSlot;
    }

    getMaxDepth(normalDepth, maxEnchantingDepth, maxXpDepth) {
        if (this.getMaxXpEnabled) return maxXpDepth;
        return (this.maxEnchanting ? maxEnchantingDepth : normalDepth) - this.serumCountValue;
    }

    handleSuperpairsRewards(items) {
        if (this.superpairsRewardsClaimed) {
            this.superpairsRewardsClaimed = false;
            this.startReopenSequence();
            return;
        }

        const rewardItem = items[13];
        if (!rewardItem) return;

        const lore = rewardItem.getLore();
        if (this.canClick() && lore && lore.join(' ').includes('Click to claim rewards')) {
            this.message('&a[Superpairs] Claiming rewards...');
            this._clickSlot(13, 'LEFT');
            this.superpairsRewardsClaimed = true;
        }
    }

    handleBuyingXp(items) {
        if (this.buyXpTargetLevel === 0) return;

        const currentLevel = this.extractXpLevel(items[SLOTS.GRAND_BOTTLE]);
        if (this.boughtXP && this.lastXpLevel !== null && currentLevel > this.lastXpLevel) recordMenuProgress(this);
        this.lastXpLevel = Math.max(this.lastXpLevel ?? 0, currentLevel);
        if (currentLevel >= this.buyXpTargetLevel) {
            this.buyXpTargetLevel = 0;
            if (this.boughtXP) {
                this.boughtXP = false;
                return this.startReopenSequence();
            }
            closeInventory();
            return this.message('Not enough bits!');
        }

        const slot = this.buyXpTargetLevel <= 100 ? SLOTS.GRAND_BOTTLE : SLOTS.TITANIC_BOTTLE;
        if (items[slot] && this.canClick() && this._clickSlot(slot)) {
            this.boughtXP = true;
            this.lastClickTime = Date.now() + 1000;
        }
    }

    startReopenSequence() {
        this.reopeningStarted = false;
        this.lastClickTime = Date.now();
        this.state = STATES.REOPENING;
    }

    handleReopening() {
        if (!this.canClick()) return;

        if (!this.reopeningStarted) {
            closeInventory();
            this.reopeningStarted = true;
            this.lastClickTime = Date.now();
        } else {
            this.message('&aReopening Experimentation Table...');
            useItem(this, /^Experimentation Table$/);
            this.ultrasequencerOrder.clear();
            this.chronomatronOrder = [];
            this.ultraPatternCaptured = false;
            this.clicks = 0;
            this.lastSlot49Item = null;
            this.superpairsCards.clear();
            this.superpairsPendingSlot = null;
            this.superpairsCurrentKey = null;
            this.lastClickTime = Date.now();
            this.state = STATES.WAITING;
        }
    }

    getControlState(items) {
        const item = items[SLOTS.CONTROL];
        if (!item) return null;

        const name = ChatLib.removeFormatting(item.getName());
        const isGlow = name === 'Remember the pattern!';
        const isClock = name.startsWith('Timer:');
        const wasClockLastFrame = this.lastSlot49Item?.startsWith('Timer:');
        if ((isGlow && wasClockLastFrame) || (isClock && this.lastSlot49Item === 'Remember the pattern!')) recordMenuProgress(this);
        return { name, isGlow, isClock, wasClockLastFrame };
    }

    captureUltrasequencerOrder(items) {
        this.ultrasequencerOrder.clear();
        for (let i = 9; i <= 44; i++) {
            if (items[i] && this.isDye(items[i])) {
                this.ultrasequencerOrder.set(items[i].getStackSize() - 1, i);
            }
        }
    }

    selectHighestStake(items, slots) {
        for (const slot of slots) {
            if (items[slot] && !this.isLocked(items[slot])) {
                if (slot === 24) this.maxEnchanting = true;
                return this._clickSlot(slot);
            }
        }
        return false;
    }

    selectSuperpairsStake(items) {
        const stakeSlots = [32, 31, 30, 23, 22, 21];

        for (const slot of stakeSlots) {
            const item = items[slot];
            if (!item || this.isLocked(item)) continue;

            const loreLines = this.getLoreLines(item);
            const lastLine = loreLines[loreLines.length - 1];

            if (lastLine && lastLine.includes('Click to play!')) {
                return this._clickSlot(slot, 'MIDDLE', /^Superpairs \(/);
            }

            if (lastLine && lastLine.includes('Not enough experience!')) {
                const requiredXp = this.extractStakeCost(item);
                if (requiredXp > 0) {
                    this.buyXpTargetLevel = requiredXp;
                    this.message('&eNeed more XP for Superpairs. Reopening to buy bottles...');
                    this.startReopenSequence();
                    return true;
                }
            }
        }
        return false;
    }

    extractStakeCost(item) {
        const loreLines = this.getLoreLines(item);
        for (const line of loreLines) {
            const match = line.match(/Starting\s+cost:\s*(\d+)\s*XP\s*Levels?/i);
            if (match) return Number.parseInt(match[1], 10);
        }
        return 0;
    }

    renewRequired(items) {
        const item = items[SLOTS.RENEW];
        if (!item) return false;
        const name = ChatLib.removeFormatting(item.getName());
        return name?.includes('Renew Experiments') ?? false;
    }

    renewExperiments(items) {
        if (this.dailyRenewalLimit === 0) return this.finishExperiments('Automatic renewals are disabled.');

        const lore = this.getLoreLines(items[SLOTS.RENEW]).join(' ').toLowerCase();
        const count = lore.match(/\brenewed\s+(\d+)\s*\/\s*(\d+)\s+charges?\s+today\b/);
        if (!count) return;

        const renewedToday = Number(count[1]);
        if (renewedToday >= Math.min(this.dailyRenewalLimit, Number(count[2]))) return this.finishExperiments('Daily renewal limit reached.');

        if (this.pendingRenewalCount === renewedToday) {
            if (Date.now() - this.lastClickTime >= 2000) this.startReopenSequence();
            return;
        }

        if (lore.includes('click to purchase')) {
            if (this._clickSlot(SLOTS.RENEW)) this.pendingRenewalCount = renewedToday;
        } else if (lore.includes('cannot afford this!')) {
            const cost = lore.match(/(\d+)\s*xp\s*levels?/);
            if (!cost) return;
            this.buyXpTargetLevel = Number(cost[1]);
            if (this.buyXpTargetLevel > 0) this._clickSlot(SLOTS.BOTTLE_MENU);
        }
    }

    finishExperiments(message) {
        closeInventory();
        this.reset();
        this.message(message);
    }

    _clickSlot(slot, clickType = 'MIDDLE', menu = null) {
        if (!menu && this.state === STATES.DECIDING && slot !== SLOTS.RENEW) {
            menu = slot === SLOTS.BOTTLE_MENU ? /^Bottles of Enchanting$/ : /^(?:Chronomatron|Ultrasequencer|Superpairs) (?:Stakes$|\()/;
        }
        const clicked = menu ? clickMenuSlot(slot, this, menu, false, clickType) : clickSlot(slot, false, clickType);
        if (clicked) this.lastClickTime = Date.now();
        return clicked;
    }

    canClick() {
        return Date.now() - this.lastClickTime >= this.actionDelay;
    }

    isStakeSelection(game, containerName) {
        const hasGameName = containerName.includes(game);
        const hasStakes = containerName.includes('Stakes');
        return hasGameName && hasStakes;
    }

    extractXpLevel(item) {
        for (const line of this.getLoreLines(item)) {
            const match = line.match(/Your\s+Exp\s+Level:\s*(\d+)/i);
            if (match) return Number.parseInt(match[1], 10);
        }
        return 0;
    }

    getChronomatronRound(items) {
        const item = items[4];
        if (!item) return null;
        const name = ChatLib.removeFormatting(item.getName());
        if (!name) return null;
        const match = name.match(/Round:\s*(\d+)/i);
        return match ? Number.parseInt(match[1], 10) : null;
    }

    getLoreLines(item) {
        return item?.getLore()?.map((line) => ChatLib.removeFormatting(line)) ?? [];
    }

    onDisable() {
        this.reset();
    }

    reset() {
        this.reopeningStarted = false;
        this.pendingRenewalCount = null;
        this.ultrasequencerOrder.clear();
        this.chronomatronOrder = [];
        this.ultraPatternCaptured = false;
        this.clicks = 0;
        this.lastSlot49Item = null;
        this.lastClickTime = Date.now();
        this.buyXpTargetLevel = 0;
        this.boughtXP = false;
        this.state = STATES.WAITING;
        this.maxEnchanting = false;
        this.superpairsRewardsClaimed = false;
        this.superpairsCards.clear();
        this.superpairsPendingSlot = null;
        this.superpairsCurrentKey = null;
    }

    isSuperpairsHidden(item) {
        const name = ChatLib.removeFormatting(item?.getName() ?? '');
        return name === '?' || name === 'Click any button!' || name === 'Click a second button!' || name === 'Next button is instantly rewarded!';
    }

    isSuperpairsPowerup(item) {
        return this.getLoreLines(item).some((line) => line.toLowerCase().includes('powerup'));
    }

    getSuperpairsKey(item) {
        const nbt = item.getNBT().toString();
        const customData = String(item.toMC()?.get?.(DataComponents.CUSTOM_DATA)?.copyTag?.() || '');
        const skyblockId = customData.match(/\bid\s*[:=]\s*"?([^",}\s]+)/i)?.[1];
        return `${item.getType().getRegistryName()}|${item.getDamage()}|${item.getStackSize()}|${skyblockId || nbt}`;
    }

    isDye(item) {
        if (!item) return false;
        const name = ChatLib.removeFormatting(item.getName());
        return name && /^\d+$/.test(name);
    }

    isLocked(item) {
        if (!item) return true;
        const lore = item.getLore();
        if (!lore) return true;
        return lore.join(' ').includes('Enchanting level too low!');
    }

    isCompleted(item) {
        if (!item) return true;
        const lore = item.getLore()?.join(' ') ?? '';
        return lore.includes('Experiment completed') || lore.includes('Add-on locked!');
    }

    onCooldown(item) {
        if (!item) return false;
        const lore = item.getLore();
        return lore ? lore.join(' ').includes('Experiments on cooldown!') : false;
    }
}

new AutoExperiments();

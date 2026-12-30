import requestV2 from '../../utils/Request';
import { interruptsBazaar, onMarketResponse } from '../../utils/BazaarMacro';
import { chat } from '../../utils/Chat';
import { DataComponents } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { MacroState } from '../../utils/MacroState';
import {
    BAZAAR_URL,
    BUY_PRICE_MENU,
    CANCEL_REQUIRES_CLAIM,
    ITEMS_URL,
    MAX_ORDER_ITEMS,
    clean,
    expectBazaarCommand,
    expectOrderClick,
    lore,
    formatCoins,
    findBazaarSlot,
    readBazaarOrders,
    skyblockItemId,
    topBuyOrderPrice,
    unitPrice,
} from '../../utils/BazaarOrders';
import { setSignLine } from '../../utils/Sign';
import { regrab, ungrab } from '../../utils/Ungrab';
import { v5Command } from '../../utils/V5Commands';
import { getConfigFile, randomInt, writeConfigFile } from '../../utils/Utils';
import { GuiStability } from '../../utils/player/GuiStability';
import { expectGui, recordBazaarProgress } from '../../utils/player/ExpectedActions';
import { clickOrderSlot, clickTradeSlot } from '../../utils/player/TradeSync';
import { closeInventory, getGuiName } from '../../utils/player/Inventory';

// This entire macro is AI generated, good luck!

const NPC_DAILY_LIMIT = 500_000_000;
const NPC_CLEANUP_LIMIT = 490_000_000;
const TRACKER_FILE = 'bazaar-npc-tracker.json';
const MAX_API_PRICE_INCREASE = 0.05;
const MIN_API_PRICE_SLACK = 1;
const GUI_TIMEOUT = 10_000;
const STUCK_RETRY_DELAY = 1_000;
const ERROR_RETRY_DELAY = { low: 30_000, high: 60_000 };
const MAX_ERROR_RETRIES = 3;
const COMMAND_CAPACITY = 10;
const COMMAND_RESTORE_TIME = 1_050; // +50ms to tolerate server lag, if server lags too much it can still kick for spam tho

class BazaarNpcMacro extends ModuleBase {
    constructor() {
        super({
            name: 'Bazaar to NPC',
            subcategory: 'Bazaar',
            description: 'Places profitable Bazaar buy orders and sells the fills to NPC.',
            tooltip: 'Requires Cookie Buff access to /bz. Only sellable items added after enabling are sold in /trades.',
            autoDisableOnWorldUnload: true,
            isMacro: true,
        });
        this.bindToggleKey();
        const dailyTrackers = getConfigFile(TRACKER_FILE);
        this.dailyTrackers = dailyTrackers && typeof dailyTrackers === 'object' && !Array.isArray(dailyTrackers) ? dailyTrackers : {};
        this.realisedProfit = 0;
        this.realisedProfitStartedAt = 0;
        this.realisedProfitElapsedMs = 0;
        this.claimedCosts = new Map();

        this.clickDelayRange = { low: 250, high: 450 };
        this.addRangeSlider(
            'Click Delay (ms)',
            50,
            2_000,
            this.clickDelayRange,
            (value) => (this.clickDelayRange = { low: Math.round(value.low), high: Math.round(value.high) }),
            'Minimum and maximum random delay before Bazaar and NPC menu clicks.'
        );
        this.inputDelayRange = { low: 250, high: 450 };
        this.addRangeSlider(
            'Input Delay (ms)',
            50,
            2_000,
            this.inputDelayRange,
            (value) => (this.inputDelayRange = { low: Math.round(value.low), high: Math.round(value.high) }),
            'Minimum and maximum random delay before commands and sign input.'
        );
        this.maxBuyOrders = 14;
        this.addSlider('Order Limit', 14, 28, 14, (limit) => (this.maxBuyOrders = Math.round(limit)), 'Maximum number of active Bazaar orders.');
        this.maxSpend = 1_000_000;
        this.addSlider(
            'Maximum Order Spend (M)',
            0.1,
            100,
            5,
            (millions) => (this.maxSpend = millions * 1_000_000),
            'Per order. Total committed coins can be the Order Limit times this value.'
        );
        this.minProfitPerItem = 1;
        this.addSlider(
            'Minimum Profit per Item',
            0,
            100_000,
            0,
            (coins) => (this.minProfitPerItem = coins),
            'Minimum coins earned on each item after buying it from Bazaar and selling it to NPC.'
        );
        this.minItemProfitPerHour = 0;
        this.addSlider(
            'Minimum Item Profit/hr (K)',
            0,
            10_000,
            100,
            (thousands) => (this.minItemProfitPerHour = thousands * 1_000),
            'Minimum estimated hourly profit for each item.'
        );
        this.minProfitPercent = 1;
        this.addSlider(
            'Minimum Profit (%)',
            0,
            100,
            5,
            (percent) => (this.minProfitPercent = percent),
            'Minimum profit as a percentage of the NPC sell value.'
        );
        this.itemNameBlacklist = [];
        this.addTextInput(
            'Item Name Blacklist',
            '',
            (value) => (this.itemNameBlacklist = String(value).split(',').map(clean).filter(Boolean)),
            'Case-insensitive item names to exclude, separated by commas.'
        );
        this.createOverlay([
            {
                title: 'Status',
                data: {
                    State: () => this.status,
                    'NPC Daily Limit': () => `${formatCoins(this.dailyTracker()?.soldCoins || 0)}/${formatCoins(NPC_DAILY_LIMIT)}`,
                    'Active Orders': () => `${this.activeTargets.length}/${this.maxBuyOrders}`,
                    'Realised Profit': () => `${formatCoins(this.realisedProfit)} coins`,
                    'Realised Profit/h': () =>
                        `${formatCoins(
                            (this.realisedProfit * 3_600_000) /
                                Math.max(1, this.realisedProfitElapsedMs + (this.realisedProfitStartedAt ? Date.now() - this.realisedProfitStartedAt : 0))
                        )} coins`,
                    'Estimated Profit/h': () => `${formatCoins(this.activeTargets.reduce((total, target) => total + Number(target.profit || 0) * 2, 0))} coins`,
                },
            },
            {
                title: 'Item',
                data: {
                    Item: () => this.target?.name || 'None',
                    'Item Profit': () => `${formatCoins(this.target?.profit || 0)} coins`,
                    'Profit %': () => `${(this.target?.profitPercent || 0).toFixed(2)}%`,
                },
            },
        ]);

        this.on('tick', () => this.runSafely(() => this.tick()));
        register('chat', (event) => this.runSafely(() => this.onChat(event)));
        v5Command('bazaar npc cleanup', () => this.startCleanup());
        this.commandTokens = COMMAND_CAPACITY;
        this.commandRefillAt = Date.now();
        this.cleanupOnEnable = false;
        this.cleanupInventory = null;
        this.cleanupFinished = false;
        this.orderGuiStability = new GuiStability();
        this.reset();
    }

    onFailsafeTrigger(event) {
        if (this.enabled && interruptsBazaar(event)) this.stopForFailsafe(event.reason, event.type);
    }

    onEnable() {
        if (MacroState.getModule('Buy Order to Sacks')?.enabled || MacroState.getModule('Gemstone Flip')?.enabled) {
            this.startBlocked = true;
            this.cleanupOnEnable = false;
            this.message('&cStop the other Bazaar macro before starting Bazaar to NPC.');
            return this.toggle(false);
        }
        const cleanupMode = this.cleanupOnEnable;
        const cleanupInventory = this.cleanupInventory;
        this.cleanupOnEnable = false;
        this.cleanupInventory = null;
        this.reset();
        this.dailyTracker();
        const inventory = Player.getInventory();
        if (!inventory) return this.fail('Could not snapshot your inventory.');
        if (
            !cleanupMode &&
            inventory
                .getItems()
                .slice(0, 36)
                .some((item) => item && item.getStackSize() > 0 && !clean(item.getName()).startsWith('skyblock menu'))
        )
            return this.fail('Empty your inventory before enabling the macro. The SkyBlock Menu can remain.');
        this.cleanupMode = cleanupMode || this.dailyTracker().soldCoins >= NPC_CLEANUP_LIMIT;
        this.startingInventory = cleanupMode && cleanupInventory ? cleanupInventory : this.inventorySnapshot(inventory.getItems());
        this.lastCheckedInventory = this.startingInventory;
        this.inventoryReady = true;
        this.realisedProfitStartedAt = Date.now();
        ungrab();
        this.message(this.cleanupMode ? '&aCleanup started' : '&aEnabled');
        this.openOrders();
    }

    onDisable() {
        if (this.startBlocked) {
            this.startBlocked = false;
            return;
        }
        if (this.realisedProfitStartedAt) this.realisedProfitElapsedMs += Date.now() - this.realisedProfitStartedAt;
        this.realisedProfitStartedAt = 0;
        const cleanupFinished = this.cleanupFinished;
        if (!cleanupFinished && this.inventoryReady) this.cleanupInventory = this.startingInventory;
        else if (cleanupFinished) this.cleanupInventory = null;
        this.requestToken++;
        closeInventory();
        regrab();
        this.reset();
        this.cleanupFinished = false;
        this.message(cleanupFinished ? '&aCleanup complete; no buy orders remain.' : '&cDisabled');
        if (!cleanupFinished) this.offerCleanup();
    }

    reset() {
        this.orderGuiStability.reset();
        this.afterTrades = null;
        this.pendingClaim = null;
        this.pendingSale = null;
        this.action = null;
        this.status = 'Idle';
        this.target = null;
        this.orderQueue = [];
        this.orderCheckQueue = [];
        this.activeTargets = [];
        this.claimedTargets = new Set();
        this.refillIds = new Set();
        this.skippedIds = new Map();
        this.consecutiveSkips = 0;
        this.claimOnly = false;
        this.openBuyOrders = [];
        this.openOrderCount = 0;
        this.existingOrdersScanned = false;
        this.orderPricesChecked = false;
        this.orderSlotsChecked = false;
        this.orderLimitReached = false;
        this.cancelQuantity = 0;
        this.bazaarData = null;
        this.itemData = null;
        this.loadingPrices = false;
        this.startingInventory = new Map();
        this.lastCheckedInventory = new Map();
        this.confirmSlot = -1;
        this.actionDelay = 0;
        this.nextActionAt = 0;
        this.deadline = 0;
        this.retryAction = null;
        this.retryAt = 0;
        this.errorRetries = 0;
        this.failedOperation = null;
        this.waitingForRetry = false;
        this.sellEmptySince = 0;
        this.orderCooldownUntil = 0;
        this.orderMissingSince = 0;
        this.cleanupMode = false;
        this.inventoryReady = false;
        this.requestToken = (this.requestToken || 0) + 1;
    }

    startCleanup() {
        if (this.enabled) return this.message('&eThe macro is already enabled.');
        this.cleanupOnEnable = true;
        this.toggle(true);
    }

    dailyTracker() {
        const name = Player.getName()?.toLowerCase();
        const today = Math.floor(Date.now() / 86_400_000);
        const tracker = this.dailyTrackers[name];
        if (tracker?.day !== today || !Number.isFinite(tracker.soldCoins) || tracker.soldCoins < 0) {
            this.dailyTrackers[name] = { day: today, soldCoins: 0 };
            writeConfigFile(TRACKER_FILE, this.dailyTrackers);
        }
        return this.dailyTrackers[name];
    }

    checkNpcLimit() {
        if (this.cleanupMode || this.waitingForRetry) return false;
        const tracker = this.dailyTracker();
        if (tracker.soldCoins < NPC_CLEANUP_LIMIT) return false;
        this.message('&eNPC sales reached 490M/500M; cleaning up buy orders and stopping.');
        this.cleanupMode = true;
        this.orderQueue = [];
        this.orderCheckQueue = [];
        this.cancelQuantity = 0;
        this.requestToken++;
        this.openOrders();
        return true;
    }

    claimItems(slot) {
        const item = Player.getContainer()?.getStackInSlot(slot);
        this.pendingClaim = { price: unitPrice(item) };
        expectGui(/\bBazaar Orders\b/i, this);
        clickOrderSlot(slot);
    }

    recordClaim(message) {
        const match = message.match(/^\[Bazaar\] Claimed ([\d,]+)x (.+) worth .* coins bought for ([\d,.]+)([kmb]?) each!$/i);
        if (!match || !this.pendingClaim) return;
        if (this.enabled) recordBazaarProgress(this);
        const quantity = Number(match[1].replace(/,/g, ''));
        const name = clean(match[2]);
        const price = match[4] ? this.pendingClaim.price : Number(match[3].replace(/,/g, ''));
        this.pendingClaim = null;
        if (!Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0) {
            return this.message('&eCould not read the claimed items purchase price for realised profit.');
        }
        if (!this.claimedCosts.has(name)) this.claimedCosts.set(name, []);
        this.claimedCosts.get(name).push({ quantity, price });
    }

    recordSale(message, coins) {
        const match = message.match(/^You sold (.+) x([\d,]+) for [\d,.]+ Coins!$/);
        if (!match || !Number.isFinite(coins) || coins <= 0) return;
        const name = clean(match[1]);
        const quantity = Number(match[2].replace(/,/g, ''));
        if (!Number.isSafeInteger(quantity) || quantity <= 0) return;
        const lots = this.claimedCosts.get(name) || [];
        if (!lots.length) return;
        let remaining = quantity;
        let cost = 0;
        for (const lot of lots) {
            const soldQuantity = Math.min(remaining, lot.quantity);
            cost += soldQuantity * lot.price;
            lot.quantity -= soldQuantity;
            remaining -= soldQuantity;
        }
        this.claimedCosts.set(
            name,
            lots.filter((lot) => lot.quantity > 0)
        );
        if (!remaining) this.realisedProfit += coins - cost;
        else this.message('&eSale cost was unavailable; excluded it from realised profit.');
    }

    offerCleanup() {
        chat(
            new TextComponent(
                { text: `${this.name}: `, color: '#5fb0ff' },
                {
                    text: '[Clean up remaining orders]',
                    color: 'yellow',
                    underline: true,
                    clickEvent: { action: 'run_command', value: '/v5 bazaar npc cleanup' },
                    hoverEvent: { action: 'show_text', value: 'Claim and cancel all buy orders, then sell their items to NPC.' },
                }
            )
        );
    }

    tick() {
        if (!this.enabled) return;
        const now = Date.now();
        if (this.checkNpcLimit()) return;
        if (this.deadline && now >= this.deadline) return this.restart(`Timed out while ${this.status.toLowerCase()}.`);
        const waitingForOrders = now < this.nextActionAt && (this.action === this.openOrders || this.action === this.placeNextOrder);
        if (waitingForOrders || (this.loadingPrices && !this.action && this.deadline)) recordBazaarProgress(this);
        if (now < this.nextActionAt) return;

        // A ready UI must advance before retries can postpone it again.
        const action = this.action;
        const retryAction = this.retryAction;
        if (action) action.call(this);
        if (!this.enabled || this.action !== action || this.retryAction !== retryAction || now < this.nextActionAt) return;
        if (retryAction && now >= this.retryAt) {
            this.nextActionAt = now + this.getDelay(this.actionDelay);
            this.retryAt = this.nextActionAt + STUCK_RETRY_DELAY;
            retryAction.call(this);
        }
    }

    runSafely(action) {
        try {
            action();
        } catch (error) {
            if (this.enabled) this.fail(`Unexpected error: ${error?.message || error}`);
            else console.error(error);
        }
    }

    getDelay(delay = this.clickDelayRange) {
        return typeof delay === 'number' ? delay : randomInt(delay.low, delay.high);
    }

    setAction(action, status, delay = this.clickDelayRange, timeout = GUI_TIMEOUT, retryAction = null) {
        this.action = action;
        this.status = status;
        this.actionDelay = delay;
        this.nextActionAt = Date.now() + this.getDelay(delay);
        this.deadline = timeout ? this.nextActionAt + timeout : 0;
        this.retryAction = retryAction;
        this.retryAt = retryAction ? this.nextActionAt + STUCK_RETRY_DELAY : 0;
    }

    clickAndWait(slot, action, status, delay = this.clickDelayRange, timeout = GUI_TIMEOUT) {
        const gui = clean(getGuiName());
        const item = clean(Player.getContainer()?.getStackInSlot(slot)?.getName?.());
        const click = () => {
            if (clean(getGuiName()) !== gui || clean(Player.getContainer()?.getStackInSlot(slot)?.getName?.()) !== item) return;
            expectOrderClick(item, this);
            clickOrderSlot(slot);
        };
        this.setAction(action, status, delay, timeout, click);
        click();
    }

    commandAndWait(command, action, status, delay = this.clickDelayRange, timeout = GUI_TIMEOUT) {
        const previousGui = getGuiName();
        let deadline = 0;
        const run = () => {
            const wait = this.runCommand(command);
            if (wait) {
                this.setAction(run, status, wait, 0);
                this.deadline = deadline;
                return;
            }
            this.setAction(waitForGui, status, delay, timeout, retry);
            deadline ||= this.deadline;
            this.deadline = deadline;
        };
        const waitForGui = () => {
            action.call(this);
            if (this.action === waitForGui || !this.retryAction) return;
            const nextRetry = this.retryAction;
            this.retryAction = () => {
                const nextAction = this.action;
                nextRetry?.call(this);
                if (this.action === nextAction && getGuiName() === previousGui) retry();
            };
            this.retryAt = this.nextActionAt + STUCK_RETRY_DELAY;
        };
        const retry = () => {
            this.setAction(run, status, this.inputDelayRange, 0);
            this.deadline = deadline;
        };
        retry();
    }

    runCommand(command) {
        const now = Date.now();
        const restored = Math.floor((now - this.commandRefillAt) / COMMAND_RESTORE_TIME);
        if (restored) {
            this.commandTokens = Math.min(COMMAND_CAPACITY, this.commandTokens + restored);
            this.commandRefillAt = this.commandTokens === COMMAND_CAPACITY ? now : this.commandRefillAt + restored * COMMAND_RESTORE_TIME;
        }
        if (!this.commandTokens) return COMMAND_RESTORE_TIME - (now - this.commandRefillAt);
        this.commandTokens--;
        expectBazaarCommand(command, this);
        ChatLib.command(command);
        return 0;
    }

    fetchPrices(adoptOnly = false, resumeChecks = false) {
        const token = ++this.requestToken;
        const generation = ChatTriggers.getScriptGeneration();
        this.loadingPrices = true;
        this.setAction(null, 'Loading prices', 0, 25_000);

        const failed = () => this.fail('Could not load Hypixel Bazaar prices.');
        const loaded = (responses) => {
            const bazaar = responses[0];
            const items = responses[1];
            if (
                !bazaar?.success ||
                !bazaar.products ||
                typeof bazaar.products !== 'object' ||
                Array.isArray(bazaar.products) ||
                !Object.keys(bazaar.products).length ||
                !items?.success ||
                !Array.isArray(items.items) ||
                !items.items.length
            )
                return failed();
            this.bazaarData = bazaar;
            this.itemData = items;
            this.adoptOpenOrders(bazaar, items);
            if (!adoptOnly) {
                this.orderQueue = this.findBestFlips(bazaar, items);
                this.refillIds.clear();
            }
            this.loadingPrices = false;
            this.clearErrorRetries('prices');
            if (adoptOnly) return this.setAction(this.inspectOrder, 'Checking duplicates');
            if (!this.orderQueue.length) {
                if (!this.activeTargets.length) {
                    this.clearErrorRetries();
                    return this.setAction(this.openOrders, 'Waiting for profitable items', 60_000, 0);
                }
                if (resumeChecks) return this.setAction(this.inspectOrder, 'Checking orders', this.clickDelayRange, 0);
                return this.setAction(this.openOrders, 'Checking orders', 0, 0);
            }

            this.message(`Found &b${this.orderQueue.length}&f profitable item${this.orderQueue.length === 1 ? '' : 's'}.`);
            this.placeNextOrder();
        };
        requestV2({ url: BAZAAR_URL, method: 'GET', json: true, timeout: 10_000 })
            .then((bazaar) => {
                if (!ChatTriggers.isScriptGenerationCurrent(generation) || !this.enabled || token !== this.requestToken) return;
                return requestV2({ url: ITEMS_URL, method: 'GET', json: true, timeout: 10_000 }).then((items) => [bazaar, items]);
            })
            .then(onMarketResponse(this, token, loaded), onMarketResponse(this, token, failed));
    }

    findBestFlips(bazaar, itemData) {
        if (!bazaar?.success || !itemData?.success) return [];
        const items = {};
        for (const item of itemData.items || []) {
            if (item.id && item.name && Number(item.npc_sell_price) > 0) items[item.id] = item;
        }

        const activeNames = new Set([...this.openBuyOrders.map((order) => clean(order.name)), ...this.activeTargets.map((target) => clean(target.name))]);
        const candidates = [];
        for (const id of Object.keys(bazaar.products || {})) {
            const item = items[id];
            const product = bazaar.products[id];
            const prices = (product.sell_summary || []).map((order) => Number(order.pricePerUnit)).filter(Number.isFinite);
            const itemName = clean(item?.name);
            if (
                !item ||
                !prices.length ||
                this.skippedIds.get(id) > Date.now() ||
                activeNames.has(itemName) ||
                this.itemNameBlacklist.some((blocked) => itemName.includes(blocked))
            )
                continue;

            const orderPrice = Math.ceil((Math.max(...prices) + 0.1) * 10) / 10;
            const npcPrice = Number(item.npc_sell_price);
            const maxQuantity = Math.min(MAX_ORDER_ITEMS, Math.floor(this.maxSpend / orderPrice));
            const halfHourVolume = Math.floor(Number(product.quick_status?.sellMovingWeek || 0) / (7 * 24 * 2));
            const quantity = Math.min(maxQuantity, halfHourVolume);
            const profitPerItem = npcPrice - orderPrice;
            const profit = profitPerItem * quantity;
            const profitPercent = (profitPerItem / npcPrice) * 100;

            if (quantity > 0 && this.isProfitablePrice({ npcPrice, quantity }, orderPrice)) {
                candidates.push({
                    id,
                    name: item.name,
                    npcPrice,
                    orderPrice,
                    expectedOrderPrice: orderPrice,
                    quantity,
                    profit,
                    profitPercent,
                });
            }
        }
        const seen = new Set();
        return candidates
            .sort(
                (a, b) =>
                    Number(this.refillIds.has(b.id)) - Number(this.refillIds.has(a.id)) ||
                    b.profit * b.profitPercent - a.profit * a.profitPercent ||
                    b.profitPercent - a.profitPercent ||
                    b.profit - a.profit
            )
            .filter((target) => !seen.has(clean(target.name)) && seen.add(clean(target.name)))
            .slice(0, Math.max(0, this.maxBuyOrders - this.openOrderCount));
    }

    adoptOpenOrders(bazaar, itemData) {
        if (!bazaar?.success || !itemData?.success) return;
        const byId = new Map();
        const byName = new Map();
        for (const item of itemData.items || []) {
            if (!item.id || !item.name || Number(item.npc_sell_price) <= 0 || !bazaar.products?.[item.id]) continue;
            byId.set(item.id, item);
            const name = clean(item.name);
            if (!byName.has(name)) byName.set(name, []);
            byName.get(name).push(item);
        }

        const unmatchedTargets = [...this.activeTargets];
        let adopted = 0;
        for (const order of this.openBuyOrders) {
            if (!Number.isFinite(order.amount) || order.amount <= 0 || !Number.isFinite(order.price) || order.price <= 0) continue;
            const existing = unmatchedTargets.findIndex(
                (target) => clean(target.name) === clean(order.name) && Math.abs(target.orderPrice - order.price) <= 0.001
            );
            if (existing !== -1) {
                unmatchedTargets.splice(existing, 1);
                continue;
            }

            const nameMatches = byName.get(clean(order.name)) || [];
            const item = byId.get(order.id) || (nameMatches.length === 1 ? nameMatches[0] : null);
            const npcPrice = Number(item?.npc_sell_price);
            if (!item || !Number.isFinite(npcPrice) || npcPrice <= order.price) continue;
            const profitPerItem = npcPrice - order.price;
            this.activeTargets.push({
                id: item.id,
                name: item.name,
                npcPrice,
                orderPrice: order.price,
                expectedOrderPrice: order.price,
                quantity: order.amount,
                profit: profitPerItem * order.amount,
                profitPercent: (profitPerItem / npcPrice) * 100,
            });
            adopted++;
        }
        if (adopted) this.message(`Adopted &b${adopted}&f existing buy order${adopted === 1 ? '' : 's'}.`);
    }

    placeNextOrder() {
        const cooldown = this.orderCooldownUntil - Date.now();
        if (cooldown > 0) return this.setAction(this.placeNextOrder, 'Bazaar order cooldown', cooldown, 0);

        this.target = this.orderQueue.shift() || null;
        if (!this.target) {
            if (this.orderCheckQueue.length) return this.setAction(this.checkNextOrder, 'Checking next order', 0, 0);
            if (!this.activeTargets.length) return this.setAction(this.openOrders, 'Waiting for profitable items', 60_000, 0);
            return this.setAction(this.openOrders, 'Checking orders', 0, 0);
        }

        this.message(
            `Ordering &b${this.target.quantity.toLocaleString()}x ${this.target.name}&f for about &6${Math.round(
                this.target.profit
            ).toLocaleString()} coins &fprofit &7(${this.target.profitPercent.toFixed(2)}%).`
        );
        this.commandAndWait(`bz ${this.target.name}`, this.openProduct, 'Opening product');
    }

    openProduct() {
        if (!clean(getGuiName()).includes('bazaar')) return;
        const slot = this.findSlot(this.target.name, true);
        if (slot === -1) return;
        this.clickAndWait(slot, this.chooseBuyOrder, 'Selecting buy order');
    }

    chooseBuyOrder() {
        const slot = this.findSlot('Create Buy Order', true);
        if (slot === -1) return;
        this.clickAndWait(slot, this.chooseAmount, 'Selecting amount');
    }

    chooseAmount() {
        const slot = this.findSlot('Custom Amount', true);
        if (slot === -1) return;
        const limit = Number(
            lore(Player.getContainer()?.getStackInSlot(slot))
                .find((line) => /^buy up to [\d,]+x\.?$/i.test(line))
                ?.match(/[\d,]+/)?.[0]
                ?.replace(/,/g, '')
        );
        if (limit > 0) this.target.quantity = Math.min(this.target.quantity, limit);
        this.clickAndWait(slot, this.enterAmount, 'Entering amount', this.inputDelayRange);
    }

    enterAmount() {
        if (!Client.currentGui?.getClassName?.().includes('Sign')) return;
        const submit = () => {
            if (!Client.currentGui?.getClassName?.().includes('Sign')) return;
            setSignLine(1, this.target.quantity);
            expectGui(BUY_PRICE_MENU, this);
            Client.currentGui.close();
        };
        this.setAction(this.choosePrice, 'Selecting price', this.clickDelayRange, GUI_TIMEOUT, submit);
        submit();
    }

    choosePrice() {
        const slot = this.findSlot('Top Order +0.1', true);
        if (slot === -1) return;
        const item = Player.getContainer()?.getStackInSlot(slot);
        if (lore(item).some((line) => /can't afford/i.test(line))) return this.retryPrices(`Can't afford the ${this.target.name} order.`);
        const price = unitPrice(item);
        if (!this.isSafePrice(price)) {
            return this.retryPrices('The +0.1 price moved too far from the API estimate or is no longer profitable.');
        }

        this.target.orderPrice = price;
        this.target.profit = (this.target.npcPrice - price) * this.target.quantity;
        this.target.profitPercent = ((this.target.npcPrice - price) / this.target.npcPrice) * 100;
        this.clickAndWait(slot, this.confirmOrder, 'Confirming order');
    }

    confirmOrder() {
        if (!clean(getGuiName()).includes('confirm buy order')) return;
        const slot = this.findSlot('Buy Order', true);
        if (slot === -1) return;
        const price = unitPrice(Player.getContainer()?.getStackInSlot(slot));
        if (!this.isSafePrice(price)) {
            return this.retryPrices('The confirmation price moved too far from the API estimate or is no longer profitable.');
        }

        this.target.orderPrice = price;
        this.target.profit = (this.target.npcPrice - price) * this.target.quantity;
        this.target.profitPercent = ((this.target.npcPrice - price) / this.target.npcPrice) * 100;
        this.confirmSlot = slot;
        this.clickAndWait(slot, this.awaitOrderCreated, 'Creating order');
    }

    awaitOrderCreated() {
        if (!Client.isInGui()) return;
        if (clean(Player.getContainer()?.getStackInSlot(this.confirmSlot)?.getName?.()) !== 'warning') return;
        this.setAction(this.waitForWarning, 'Waiting for Bazaar warning');
    }

    waitForWarning() {
        const name = clean(Player.getContainer()?.getStackInSlot(this.confirmSlot)?.getName?.());
        if (!name || name === 'warning') return;
        this.clickAndWait(this.confirmSlot, this.awaitOrderCreated, 'Creating order');
    }

    openOrders(claimOnly = false) {
        this.claimOnly ||= claimOnly;
        this.claimedTargets = new Set();
        this.orderCheckQueue = [];
        this.orderPricesChecked = this.claimOnly;
        this.orderSlotsChecked = this.claimOnly;
        this.commandAndWait('managebazaarorders', this.inspectOrder, 'Opening Bazaar orders');
    }

    inspectOrder() {
        if (!clean(getGuiName()).includes('bazaar orders')) return;

        this.scanOpenOrders();
        if (this.cleanupMode) return this.cleanupOrders();
        if (this.bazaarData && this.itemData) this.adoptOpenOrders(this.bazaarData, this.itemData);
        if (!this.existingOrdersScanned) {
            this.existingOrdersScanned = true;
            if (this.openBuyOrders.length) {
                return this.fetchPrices(true);
            }
        }
        const openTargets = [];
        const usedOrderSlots = new Set();
        let claimable = null;
        let completed = null;
        for (const target of this.activeTargets) {
            const slot = this.findOrderSlot(target, usedOrderSlots);
            if (slot === -1) continue;
            usedOrderSlots.add(slot);
            openTargets.push(target);
            const stack = Player.getContainer().getStackInSlot(slot);
            const orderLore = lore(stack);
            if (!this.claimedTargets.has(target) && orderLore.some((line) => /^you have [\d,]+ items? to claim!$/i.test(line))) {
                claimable ||= { target, slot };
                if (!completed && orderLore.some((line) => /^filled: .+ 100%!$/i.test(line))) completed = { target, slot };
            }
        }

        this.activeTargets = openTargets;
        if (completed) {
            const hasNewItems = this.hasInventoryIncrease();
            if (this.inventoryFull()) {
                if (hasNewItems) return this.setAction(this.openTrades, 'Inventory full', 0, 0);
                return this.fail('Inventory is full, but none of it was added by this macro.');
            }
            this.target = completed.target;
            this.refillIds.add(completed.target.id);
            this.orderQueue = [];
            this.claimedTargets.add(completed.target);
            this.claimItems(completed.slot);
            return this.setAction(this.inspectOrder, 'Claiming items', this.clickDelayRange, 0);
        }
        if (!this.orderLimitReached && !this.orderSlotsChecked && this.openOrderCount < this.maxBuyOrders) {
            this.orderSlotsChecked = true;
            if (this.orderQueue.length) return this.placeNextOrder();
            return this.fetchPrices(false, true);
        }
        if (!this.orderPricesChecked) {
            this.orderPricesChecked = true;
            const counts = new Map();
            for (const order of this.openBuyOrders) counts.set(clean(order.name), (counts.get(clean(order.name)) || 0) + 1);
            const duplicate = this.activeTargets.find((target) => counts.get(clean(target.name)) > 1);
            this.orderCheckQueue = duplicate ? [duplicate] : [...this.activeTargets];
            return this.checkNextOrder();
        }

        const hasNewItems = this.hasInventoryIncrease();
        if (this.inventoryFull()) {
            if (hasNewItems) return this.setAction(this.openTrades, 'Inventory full', 0, 0);
            return this.fail('Inventory is full, but none of it was added by this macro.');
        }
        if (claimable) {
            this.target = claimable.target;
            this.claimedTargets.add(claimable.target);
            this.claimItems(claimable.slot);
            return this.setAction(this.inspectOrder, 'Claiming items', this.clickDelayRange, 0);
        }
        if (hasNewItems) return this.setAction(this.openTrades, 'Selling claimed items', 0, 0);
        this.orderQueue = [];
        this.claimOnly = false;
        this.clearErrorRetries();
        this.setAction(this.openOrders, 'Checking orders', 0, 0);
    }

    cleanupOrders() {
        const items = Player.getContainer()?.getItems() || [];
        const buySlots = [];
        for (let slot = 0; slot < Math.max(0, items.length - 36); slot++) {
            if (clean(items[slot]?.getName?.()).startsWith('buy ')) buySlots.push(slot);
        }

        const hasNewItems = this.hasInventoryIncrease();
        const inventoryFull = this.inventoryFull();
        if (inventoryFull && hasNewItems) return this.setAction(this.openTrades, 'Inventory full', 0, 0);

        const claimSlot = buySlots.find((slot) => lore(items[slot]).some((line) => /^you have [\d,]+ items? to claim!$/i.test(line)));
        if (claimSlot !== undefined && inventoryFull) {
            return this.fail('Inventory is full, but none of it can be sold by this cleanup.');
        }
        if (claimSlot !== undefined) {
            this.claimItems(claimSlot);
            return this.setAction(this.inspectOrder, 'Claiming items', this.clickDelayRange, 0);
        }
        if (buySlots.length) {
            const item = items[buySlots[0]];
            this.pendingClaim = { price: unitPrice(item) };
            return this.clickAndWait(buySlots[0], this.cancelCleanupOrder, 'Opening buy order');
        }
        if (hasNewItems) return this.setAction(this.openTrades, 'Selling claimed items', 0, 0);

        this.cleanupFinished = true;
        this.toggle(false);
    }

    cancelCleanupOrder() {
        const gui = clean(getGuiName());
        if (gui.includes('bazaar orders') && !this.pendingClaim) return this.openOrders();
        if (!gui.includes('order options')) return;
        const slot = this.findSlot('Cancel Order', true);
        if (slot !== -1) this.clickAndWait(slot, this.afterOrderCancelled, 'Cancelling buy order');
    }

    checkNextOrder() {
        this.target = this.orderCheckQueue.shift() || null;
        if (!this.target) return this.commandAndWait('managebazaarorders', this.inspectOrder, 'Checking filled orders');
        this.commandAndWait(`bz ${this.target.name}`, this.openOrderCheck, 'Checking Item');
    }

    openOrderCheck() {
        if (!clean(getGuiName()).includes('bazaar')) return;
        const slot = this.findSlot(this.target.name, true);
        if (slot === -1) return;
        this.clickAndWait(slot, this.checkProductOrder, 'Checking Item');
    }

    checkProductOrder() {
        const slot = this.findSlot('Create Buy Order', true);
        if (slot === -1) return;
        const topPrice = topBuyOrderPrice(Player.getContainer()?.getStackInSlot(slot));
        if (!Number.isFinite(topPrice)) return;
        const duplicateCount = this.openBuyOrders.filter((order) => clean(order.name) === clean(this.target.name)).length;
        if (duplicateCount < 2 && topPrice <= this.target.orderPrice + 0.001) {
            return this.setAction(this.checkNextOrder, 'Checking next order', 0, 0);
        }

        this.target.expectedOrderPrice = Math.ceil((topPrice + 0.1) * 10) / 10;
        this.cancelQuantity = 0;
        this.orderMissingSince = 0;
        this.message(
            duplicateCount > 1
                ? `&eFound ${duplicateCount} ${this.target.name} orders; cancelling all before relisting.`
                : `&e${this.target.name} was outbid at ${topPrice.toLocaleString()} coins; relisting.`
        );
        this.reopenOutbidOrder();
    }

    reopenOutbidOrder() {
        this.commandAndWait('managebazaarorders', this.openOutbidOrder, 'Opening outbid order');
    }

    targetBuyOrders() {
        if (!this.orderGuiStability.update()) return null;
        return readBazaarOrders()?.filter((order) => order.side === 'buy' && clean(order.name) === clean(this.target.name));
    }

    openOutbidOrder() {
        const orders = this.targetBuyOrders();
        if (!orders) return;
        const order = orders.find((order) => Math.abs(order.price - this.target.orderPrice) <= 0.001) || orders[0];
        if (!order) {
            if (!this.orderMissingSince) this.orderMissingSince = Date.now();
            if (Date.now() - this.orderMissingSince < STUCK_RETRY_DELAY * 2) return;
            this.orderMissingSince = 0;
            return this.finishOrderCancellation();
        }
        this.orderMissingSince = 0;
        if (this.inventoryFull()) {
            if (this.hasInventoryIncrease()) return this.setAction(() => this.openTrades(this.reopenOutbidOrder), 'Inventory full', 0, 0);
            return this.fail('Inventory is full, but none of it was added by this macro.');
        }
        this.outbidCount = orders.length;
        this.pendingClaim = { price: order.price };
        this.clickAndWait(order.slot, this.cancelOutbidOrder, 'Opening outbid order');
    }

    cancelOutbidOrder() {
        const gui = clean(getGuiName());
        if (gui.includes('bazaar orders')) {
            if (!this.pendingClaim || this.targetBuyOrders()?.length < this.outbidCount) return this.reopenOutbidOrder();
            return;
        }
        if (!gui.includes('order options')) return;
        const slot = this.findSlot('Cancel Order', true);
        if (slot === -1) return;

        const missingLine = lore(Player.getContainer()?.getStackInSlot(slot)).find((line) => /[\d,]+x missing items?/i.test(line));
        const quantity = Number(missingLine?.match(/([\d,]+)x missing items?/i)?.[1]?.replace(/,/g, ''));
        if (!Number.isFinite(quantity) || quantity <= 0) return this.fail('Could not read the remaining quantity before relisting.');

        this.pendingCancelQuantity = quantity;
        this.clickAndWait(slot, this.afterOrderCancelled, 'Cancelling outbid order');
    }

    afterOrderCancelled() {
        if (this.cleanupMode) return this.inspectOrder();
        const orders = this.targetBuyOrders();
        if (!orders || orders.length >= this.outbidCount) return;
        this.cancelQuantity += this.pendingCancelQuantity;
        const name = clean(this.target.name);
        this.activeTargets = this.activeTargets.filter((active) => clean(active.name) !== name);
        this.orderCheckQueue = this.orderCheckQueue.filter((target) => clean(target.name) !== name);
        this.orderQueue = this.orderQueue.filter((target) => clean(target.name) !== name);

        this.setAction(orders.length ? this.openOutbidOrder : this.finishOrderCancellation, 'Checking remaining outbid orders', 0);
    }

    finishOrderCancellation() {
        const target = this.target;
        if (this.hasInventoryIncrease()) return this.setAction(this.openTrades, 'Selling claimed items', 0, 0);
        if (this.cancelQuantity <= 0) return this.checkNextOrder();
        const quantity = Math.min(MAX_ORDER_ITEMS, this.cancelQuantity, Math.floor(this.maxSpend / target.expectedOrderPrice));
        this.cancelQuantity = 0;
        if (quantity > 0) {
            target.quantity = quantity;
            target.profit = (target.npcPrice - target.expectedOrderPrice) * quantity;
            target.profitPercent = ((target.npcPrice - target.expectedOrderPrice) / target.npcPrice) * 100;
        }

        if (quantity > 0 && this.isProfitablePrice(target, target.expectedOrderPrice)) {
            this.orderQueue.unshift(target);
            this.message(`Relisting one &b${quantity.toLocaleString()}x ${target.name}&f order.`);
            return this.placeNextOrder();
        }
        this.skippedIds.set(target.id, Date.now() + 60_000);
        this.message(`&eSkipping ${target.name}; the new top order is no longer profitable.`);
        this.checkNextOrder();
    }

    openTrades(afterTrades = null) {
        this.afterTrades = afterTrades;
        this.sellEmptySince = 0;
        this.commandAndWait('trades', this.sellItems, 'Opening Trades');
    }

    sellItems() {
        const now = Date.now();
        if (getGuiName() !== 'Trades') {
            if (!this.retryAction) this.commandAndWait('trades', this.sellItems, 'Reopening Trades');
            return;
        }
        this.retryAction = null;
        this.deadline = 0;
        const items = Player.getContainer()?.getItems() || [];
        if (items.length < 90) return;
        if (this.pendingSale) {
            const remaining = this.inventorySnapshot(items.slice(54)).get(this.pendingSale.key) || 0;
            if (remaining >= this.pendingSale.quantity) {
                if (now >= this.pendingSale.deadline) return this.fail('NPC sale could not be confirmed.');
                if (now - this.pendingSale.at < STUCK_RETRY_DELAY) {
                    this.nextActionAt = now + this.getDelay();
                    return;
                }
            } else {
                recordBazaarProgress(this, 'trades');
                this.pendingSale = null;
            }
        }
        const slot = this.findNewSellSlot(items);
        if (slot !== -1) {
            const tracker = this.dailyTracker();
            if (tracker.soldCoins >= NPC_DAILY_LIMIT) return this.fail('NPC daily limit reached; remaining items could not be sold.', false);
            const sellPrice = Number(
                lore(items[slot])
                    .join(' ')
                    .match(/\bSell Price:?\s+([\d,.]+)\s+Coins?\b/i)?.[1]
                    ?.replace(/,/g, '')
            );
            if (Number.isFinite(sellPrice) && tracker.soldCoins + sellPrice > NPC_DAILY_LIMIT) {
                return this.fail('The next stack would exceed the NPC daily sell limit; remaining items were left in your inventory.', false);
            }
            const key = this.itemKey(items[slot]);
            this.pendingSale = {
                at: now,
                deadline: this.pendingSale?.deadline ?? now + GUI_TIMEOUT,
                key,
                quantity: this.inventorySnapshot(items.slice(54)).get(key) || 0,
            };
            this.sellEmptySince = 0;
            clickTradeSlot(slot, { sellSlot: true });
            this.status = 'Selling to NPC';
            this.nextActionAt = Date.now() + this.getDelay();
            return;
        }

        if (!this.sellEmptySince) this.sellEmptySince = now;
        if (now - this.sellEmptySince < 1_000) {
            this.status = 'Finishing NPC sales';
            this.nextActionAt = now + this.getDelay();
            return;
        }

        this.lastCheckedInventory = this.inventorySnapshot();
        this.clearErrorRetries();
        let nextAction = this.openOrders;
        if (!this.cleanupMode) {
            if (this.afterTrades) nextAction = this.afterTrades;
            else if (this.cancelQuantity > 0) nextAction = this.finishOrderCancellation;
            else if (this.orderQueue.length) nextAction = this.placeNextOrder;
        }
        this.setAction(nextAction, 'Resuming Bazaar', 0, 0);
    }

    onChat(event) {
        const message = ChatLib.removeFormatting(event?.message?.getUnformattedText?.() ?? event?.message?.getString?.() ?? '').trim();
        if (
            this.enabled &&
            this.pendingSale &&
            /^You\b/i.test(message) &&
            /\b(?:sell(?:ing)?|sold)\b/i.test(message) &&
            /\b(?:limit|cap|maximum|only)\b/i.test(message) &&
            /\b(?:NPCs?|daily|today|per day|a day)\b/i.test(message)
        ) {
            return this.fail('The server rejected an NPC sale because of the daily limit; remaining items were left in your inventory.', false);
        }
        const sold = message.match(/^You sold .+ for ([\d,.]+) Coins!$/);
        if (sold) {
            const coins = Number(sold[1].replace(/,/g, ''));
            const tracker = this.dailyTracker();
            if (tracker && Number.isFinite(coins) && coins > 0) {
                tracker.soldCoins += coins;
                writeConfigFile(TRACKER_FILE, this.dailyTrackers);
            }
            this.recordSale(message, coins);
            if (this.enabled) this.checkNpcLimit();
        }
        this.recordClaim(message);
        if (!this.enabled || this.waitingForRetry) return;
        if (this.action === this.afterOrderCancelled && message === CANCEL_REQUIRES_CLAIM) {
            return this.cleanupMode ? this.openOrders() : this.reopenOutbidOrder();
        }
        if (this.cleanupMode) return;
        if (/^\[Bazaar\] You reached your maximum of [\d,]+ Bazaar orders!$/.test(message)) {
            this.orderLimitReached = true;
            this.orderQueue = [];
            this.message('&eMaximum Bazaar orders reached; monitoring existing orders.');
            return this.setAction(this.openOrders, 'Checking orders', 0, 0);
        }
        if (message.includes('[Bazaar] Placing orders is on cooldown for up to 1 minute!')) {
            if (this.action === this.awaitOrderCreated && this.target) this.orderQueue.unshift(this.target);
            this.orderCooldownUntil = Date.now() + 20_000;
            this.message('&eOrder placement is on cooldown; checking existing orders for 20 seconds.');
            return this.setAction(this.openOrders, 'Bazaar order cooldown', 0, 0);
        }
        if (this.action !== this.awaitOrderCreated) return;
        if (message.includes('[Bazaar] Buy Order Setup!')) {
            this.consecutiveSkips = 0;
            this.target.expectedOrderPrice = this.target.orderPrice;
            this.activeTargets.push(this.target);
            this.clearErrorRetries();
            this.setAction(this.placeNextOrder, 'Placing next order', 0, 0);
        } else if (/not enough coins|couldn't afford|cannot afford/i.test(message)) {
            this.orderQueue = [];
            if (!this.activeTargets.length) return this.fail('Not enough coins for that order. Lower Maximum Order Spend.');
            this.message('&eNot enough coins for more orders; monitoring the placed orders.');
            this.setAction(this.openOrders, 'Checking orders', 0, 0);
        }
    }

    findSlot(name, exact = false) {
        return findBazaarSlot(name, exact);
    }

    scanOpenOrders() {
        const items = Player.getContainer()?.getItems() || [];
        const buyOrders = [];
        let count = 0;
        for (let slot = 0; slot < Math.max(0, items.length - 36); slot++) {
            const stack = items[slot];
            const match = clean(stack?.getName?.()).match(/^(buy|sell) (.+)$/);
            if (!match) continue;
            count++;
            if (match[1] !== 'buy') continue;
            const orderLore = lore(stack);
            const amount = Number(
                orderLore
                    .find((line) => /^order amount:\s*[\d,]+x/i.test(line))
                    ?.match(/[\d,]+/)?.[0]
                    ?.replace(/,/g, '')
            );
            buyOrders.push({
                id: skyblockItemId(stack),
                name: ChatLib.removeFormatting(String(stack.getName()))
                    .trim()
                    .replace(/^BUY\s+/i, ''),
                amount,
                price: unitPrice(stack),
            });
        }
        this.openBuyOrders = buyOrders;
        if (count < this.openOrderCount) this.orderLimitReached = false;
        this.openOrderCount = count;
    }

    findOrderSlot(target, excluded = new Set()) {
        const items = Player.getContainer()?.getItems() || [];
        const targetName = clean(target.name);
        let fallback = -1;
        for (let slot = 0; slot < Math.max(0, items.length - 36); slot++) {
            if (excluded.has(slot)) continue;
            const name = clean(items[slot]?.getName?.());
            if (!name.startsWith('buy ') || name.slice(4) !== targetName) continue;
            if (fallback === -1) fallback = slot;
            const price = unitPrice(items[slot]);
            if (Number.isFinite(price) && Math.abs(price - target.orderPrice) <= 0.001) return slot;
        }
        return fallback;
    }

    itemKey(item) {
        if (!item) return null;
        let customData = '';
        try {
            customData = String(item.toMC()?.get?.(DataComponents.CUSTOM_DATA)?.copyTag?.() || '');
        } catch (error) {}
        if (!customData) customData = String(item.getNBT()).match(/\bid\s*[:=]\s*"?([^",}\s]+)/i)?.[1] || '';
        return `${item.getType().getRegistryName()}|${item.getDamage()}|${customData}`;
    }

    inventorySnapshot(items = Player.getInventory()?.getItems() || []) {
        const snapshot = new Map();
        for (const item of items) {
            const key = this.itemKey(item);
            if (key) snapshot.set(key, (snapshot.get(key) || 0) + Number(item.getStackSize() || 0));
        }
        return snapshot;
    }

    hasInventoryIncrease() {
        for (const [key, count] of this.inventorySnapshot()) {
            if (count > (this.lastCheckedInventory.get(key) || 0)) return true;
        }
        return false;
    }

    inventoryFull() {
        const items = Player.getInventory()?.getItems() || [];
        return items.length >= 36 && items.slice(0, 36).every((item) => item != null);
    }

    findNewSellSlot(items) {
        const groups = new Map();
        for (let slot = 54; slot < items.length; slot++) {
            const item = items[slot];
            const key = this.itemKey(item);
            if (!key) continue;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push({
                slot,
                size: Number(item.getStackSize() || 0),
                sellable: lore(item).some((line) => line.includes('Sell Price')),
            });
        }

        for (const [key, stacks] of groups) {
            let reserved = 0;
            const baseline = this.startingInventory.get(key) || 0;
            stacks.sort((a, b) => Number(a.sellable) - Number(b.sellable) || a.size - b.size);
            for (const stack of stacks) {
                if (reserved < baseline) {
                    reserved += stack.size;
                    continue;
                }
                if (stack.sellable) return stack.slot;
            }
        }
        return -1;
    }

    isProfitablePrice(target, price) {
        const profitPerItem = target.npcPrice - price;
        return (
            Number.isFinite(price) &&
            profitPerItem > 0 &&
            profitPerItem >= this.minProfitPerItem &&
            (profitPerItem / target.npcPrice) * 100 >= this.minProfitPercent &&
            profitPerItem * target.quantity * 2 >= this.minItemProfitPerHour &&
            price * target.quantity <= this.maxSpend
        );
    }

    isSafePrice(price) {
        const expectedPrice = Number(this.target.expectedOrderPrice);
        const priceSlack = Math.max(MIN_API_PRICE_SLACK, expectedPrice * MAX_API_PRICE_INCREASE);
        return this.isProfitablePrice(this.target, price) && Number.isFinite(expectedPrice) && price <= expectedPrice + priceSlack;
    }

    retryPrices(message) {
        this.message(`&e${message}`);
        if (this.target?.id) this.skippedIds.set(this.target.id, Date.now() + 60_000);
        if (++this.consecutiveSkips >= 3) {
            this.consecutiveSkips = 0;
            this.orderQueue = [];
            this.message('&eSkipped 3 items in a row; claiming and selling filled orders.');
            return this.openOrders(true);
        }
        this.setAction(this.placeNextOrder, 'Skipping item', 0, 0);
    }

    restart(message) {
        if (!this.enabled || this.waitingForRetry) return;
        if (this.errorRetries >= MAX_ERROR_RETRIES) return this.fail(`${message} Still failing after ${MAX_ERROR_RETRIES} retries.`, false);
        const errorRetries = this.errorRetries + 1;
        const retryDelay = this.getDelay(ERROR_RETRY_DELAY);
        const retryStatus = `Retrying in ${(retryDelay / 1_000).toFixed(1)}s (${errorRetries}/${MAX_ERROR_RETRIES})`;
        const failedOperation = this.failedOperation || (this.loadingPrices ? 'prices' : 'workflow');
        const startingInventory = this.startingInventory;
        const lastCheckedInventory = this.lastCheckedInventory;
        const cleanupMode = this.cleanupMode;
        this.message(`&e${message} ${retryStatus}.`);
        closeInventory();
        this.reset();
        this.startingInventory = startingInventory;
        this.lastCheckedInventory = lastCheckedInventory;
        this.cleanupMode = cleanupMode;
        this.inventoryReady = true;
        this.errorRetries = errorRetries;
        this.failedOperation = failedOperation;
        this.waitingForRetry = true;
        this.setAction(
            () => {
                this.waitingForRetry = false;
                this.openOrders();
            },
            retryStatus,
            retryDelay,
            0
        );
    }

    clearErrorRetries(operation = null) {
        if (operation && this.failedOperation !== operation) return;
        this.errorRetries = 0;
        this.failedOperation = null;
    }

    fail(message, retryable = true) {
        if (retryable && this.inventoryReady) return this.restart(message);
        this.message(`&c${message}`);
        this.toggle(false);
    }
}

new BazaarNpcMacro();

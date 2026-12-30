import { BazaarMacro } from '../../utils/BazaarMacro';
import { CANCEL_REQUIRES_CLAIM, clean, findBazaarSlot, lore, marketItem, number, sacksFull, sameOrder, skyblockItemId } from '../../utils/BazaarOrders';
import { MacroState } from '../../utils/MacroState';
import { regrab, ungrab } from '../../utils/Ungrab';
import { recordBazaarProgress } from '../../utils/player/ExpectedActions';
import { closeInventory, getGuiName } from '../../utils/player/Inventory';

const CLAIM_RECHECK_DELAY = 2_000;
const MAX_STALLED_CLAIMS = 3;

export function canCollectBuyOrder(order, keepInInventory) {
    return order.side === 'buy' && order.canClaim && (order.canClaimIntoSacks || keepInInventory?.(order) === true);
}

class BuyOrderToSacks extends BazaarMacro {
    constructor() {
        super({
            name: 'Buy Order to Sacks',
            description: 'Claims Bazaar buy orders into sacks.',
            tooltip: 'Requires Cookie Buff and sacks. Only collects buy orders that offer Shift Left-click to claim into Sacks.',
        });
        this.whitelist = null;
        this.blacklist = [];
        this.addTextInput(
            'Item Whitelist',
            '',
            (value) => {
                const entries = String(value).split(',').map(clean).filter(Boolean);
                this.whitelist = entries.length ? entries : null;
            },
            'Exact item names or SkyBlock IDs, separated by commas. Empty means all buy orders.'
        );
        this.addTextInput(
            'Item Blacklist',
            '',
            (value) => (this.blacklist = String(value).split(',').map(clean).filter(Boolean)),
            'Exact names or IDs to skip. Blacklist takes priority.'
        );
        this.pendingTransfer = null;
        this.createOverlay([{ title: 'Status', data: { State: () => this.status, Item: () => this.target?.name || 'None' } }]);
    }

    start(options = {}, callback = null) {
        if (this.enabled) return false;
        this.startOptions = options;
        this.callback = callback;
        this.toggle(true, options?.owner ?? true);
        return true;
    }

    cancel() {
        if (this.enabled) this.toggle(false);
    }

    onEnable() {
        this.resetActions();
        this.result = null;
        this.orders = [];
        this.cancelledOrders = [];
        this.completionSnapshot = null;
        this.target = null;
        this.stalledClaims = 0;
        this.runOptions = this.startOptions || { whitelist: this.whitelist, blacklist: this.blacklist };
        this.startOptions = null;
        this.allowed = this.runOptions.whitelist == null ? null : new Set(Array.from(this.runOptions.whitelist).map(clean));
        this.blocked = new Set(Array.from(this.runOptions.blacklist || []).map(clean));
        if (!this.isParentManaged && (MacroState.getModule('Gemstone Flip')?.enabled || MacroState.getModule('Bazaar to NPC')?.enabled)) {
            return this.fail('Stop the other Bazaar macro before claiming orders.');
        }
        this.ownsGui = true;
        if (!this.isParentManaged) ungrab();
        this.market = this.runOptions.market || null;
        if (!this.market && (this.allowed?.size || this.blocked.size)) return this.loadMarket(this.openOrders, { itemsOnly: true });
        if (this.runOptions.keepOrdersOpen && clean(getGuiName()).includes('bazaar orders')) {
            return this.setAction(this.inspectOrders, 'Checking Bazaar orders');
        }
        this.openOrders();
    }

    onDisable(context) {
        const callback = this.callback;
        const result = this.result || {
            success: false,
            reason: context === 'failsafe' ? 'Bazaar collection interrupted by a failsafe.' : 'Cancelled',
            orders: this.orders,
        };
        this.callback = null;
        this.startOptions = null;
        this.resetActions();
        if (this.ownsGui && (!result.success || !this.runOptions.keepOrdersOpen)) closeInventory();
        if (!this.isParentManaged) {
            if (this.ownsGui) regrab();
            this.message(result.success ? '&aNo more matching buy orders to claim into sacks.' : '&cStopped');
        }
        this.ownsGui = false;
        this.runOptions = null;
        if (typeof callback === 'function') callback(result);
    }

    matches(order) {
        if (!this.blocked.size && (this.allowed === null || this.allowed.has(clean(order.name)))) return true;
        const item = marketItem(this.market?.items || [], order);
        const keys = [clean(order.name), clean(order.id), clean(item?.id)].filter(Boolean);
        return !keys.some((key) => this.blocked.has(key)) && (this.allowed === null || keys.some((key) => this.allowed.has(key)));
    }

    shouldCancel(order) {
        return this.runOptions.cancelOrders && (this.runOptions.cancelBelowPrice == null || order.price + 0.001 < this.runOptions.cancelBelowPrice);
    }

    openOrders() {
        this.commandAndWait('managebazaarorders', this.inspectOrders, 'Opening Bazaar orders');
    }

    inspectOrders(orders = this.readOrders()) {
        if (!orders) return;
        this.orders = orders;
        const transfer = this.pendingTransfer;
        if (transfer) {
            if (!this.matches(transfer.order)) return this.fail('A previous Bazaar operation needs recovery with a matching whitelist.');
            const matching = orders.filter((order) => sameOrder(order, transfer.order));
            if (transfer.stage === 'claiming') {
                const count = this.inventoryCount(transfer.order);
                if (!Number.isFinite(count)) return;
                if (count <= transfer.inventoryBefore && !matching.some((order) => order.canClaim)) {
                    return this.fail('Could not confirm the previous direct claim in inventory.');
                }
            } else if (matching.length < transfer.beforeCount) {
                this.cancelledOrders.push(transfer.order);
            }
            this.pendingTransfer = null;
        }
        const buys = orders.filter((order) => order.side === 'buy' && this.matches(order));
        const keepInInventory = (order) => typeof this.runOptions.keepInInventory === 'function' && this.runOptions.keepInInventory(order);
        this.target =
            buys.find((order) => (!this.runOptions.filledOnly || order.completed || this.shouldCancel(order)) && canCollectBuyOrder(order, keepInInventory)) ||
            buys.find((order) => this.shouldCancel(order) && !order.completed && order.claimStateKnown && !order.canClaim);
        if (!this.target) {
            if (this.completionSnapshot !== this.orderSnapshot) {
                this.completionSnapshot = this.orderSnapshot;
                return this.setAction(this.openOrders, 'Verifying remaining orders', 1_000, 0);
            }
            const unreadable = buys.find((order) => !order.claimStateKnown);
            if (unreadable) return this.fail(`Could not read the claim status of ${unreadable.name}.`);
            const blocked = buys.find((order) => this.shouldCancel(order) && order.canClaim);
            if (blocked) return this.fail(`Cannot cancel ${blocked.name}. The remaining items cannot be claimed into sacks.`);
            return this.finish();
        }
        this.completionSnapshot = null;
        if (!this.target.canClaim) return this.openCancellation(this.target);
        if (keepInInventory(this.target) === true) {
            const inventoryBefore = this.inventoryCount(this.target);
            if (!Number.isFinite(inventoryBefore)) return this.fail('Could not read the inventory before claiming.');
            this.pendingTransfer = { order: this.target, stage: 'claiming', inventoryBefore };
            return this.clickAndWait(this.target.slot, this.waitForInventoryClaim, 'Claiming into inventory');
        }
        this.claimRecheckAt = Date.now() + CLAIM_RECHECK_DELAY;
        this.clickAndWait(this.target.slot, this.waitForSackClaim, 'Claiming into sacks', this.clickDelay, 'LEFT', true);
    }

    inventoryCount(order) {
        const items = Player.getInventory()?.getItems();
        if (!items || items.length < 36) return NaN;
        return items.slice(0, 36).reduce((total, item) => {
            const matches = clean(item?.getName?.()) === clean(order.name) || (order.id && skyblockItemId(item) === order.id);
            return total + (matches ? Number(item?.getStackSize?.() || 0) : 0);
        }, 0);
    }

    waitForInventoryClaim() {
        if (this.inventoryCount(this.target) > this.pendingTransfer.inventoryBefore) {
            this.pendingTransfer = null;
            this.openOrders();
        }
    }

    waitForSackClaim(refreshed = false) {
        const orders = this.readOrders(this.target.slot);
        if (orders) {
            const matches = (order) => sameOrder(order, this.target);
            const current = orders.find((order) => order.slot === this.target.slot && order.side === 'buy' && order.name === this.target.name);
            // An identical order can move into the same slot when a completed order disappears.
            const removed = orders.filter(matches).length < this.orders.filter(matches).length;
            const progressed = current?.canClaimIntoSacks && (current.claimable < this.target.claimable || current.claimed > this.target.claimed);
            if (!current?.canClaim || removed || progressed) {
                recordBazaarProgress(this);
                this.stalledClaims = 0;
                return this.inspectOrders(orders);
            }
            if (refreshed) {
                this.stalledClaims++;
                if (!current.canClaimIntoSacks || this.stalledClaims >= MAX_STALLED_CLAIMS) {
                    return this.fail(`Could not transfer the remaining ${this.target.name} into sacks. Check available sack space.`);
                }
                return this.inspectOrders(orders);
            }
        }
        if (!refreshed && Date.now() >= this.claimRecheckAt) {
            this.commandAndWait('managebazaarorders', () => this.waitForSackClaim(true), 'Rechecking sack claim');
        }
    }

    openCancellation(order) {
        this.cancelCount = this.orders.filter((entry) => sameOrder(entry, order)).length;
        if (!this.cancelCount || !Number.isFinite(order.price) || !Number.isFinite(order.amount)) return this.fail('Could not identify the order to cancel.');
        this.clickAndWait(order.slot, this.cancelOrder, 'Opening order options', this.clickDelay, 'RIGHT');
    }

    cancelOrder() {
        if (!clean(getGuiName()).includes('order options')) return;
        const slot = findBazaarSlot('Cancel Order', true);
        if (slot === -1) return;
        const remaining = number(
            lore(Player.getContainer()?.getStackInSlot(slot))
                .join('\n')
                .match(/([\d,]+)x missing items?/i)?.[1]
        );
        if (!Number.isSafeInteger(remaining) || remaining < 0) return this.fail('Could not read the unfilled quantity before cancelling.');
        this.pendingTransfer = { order: { ...this.target, remaining }, stage: 'cancelling', beforeCount: this.cancelCount };
        this.clickAndWait(slot, this.waitForCancellation, 'Cancelling order');
    }

    waitForCancellation() {
        const orders = this.readOrders();
        if (!orders || orders.filter((order) => sameOrder(order, this.target)).length >= this.cancelCount) return;
        this.inspectOrders(orders);
    }

    recheckNewFills() {
        const orders = this.readOrders();
        if (!orders) return;
        const matches = orders.filter((order) => sameOrder(order, this.target));
        if (matches.length >= this.cancelCount && !matches.some((order) => order.canClaim)) return;
        this.inspectOrders(orders);
    }

    onChat(message) {
        if (this.action === this.waitForCancellation && message === CANCEL_REQUIRES_CLAIM) {
            this.pendingTransfer = null;
            return this.commandAndWait('managebazaarorders', this.recheckNewFills, 'Rechecking order with new fills');
        }
        if (sacksFull(message)) this.fail(`Inventory or sacks are full: ${message}`);
    }

    finish() {
        this.result = { success: true, orders: this.orders, cancelledOrders: this.cancelledOrders };
        this.toggle(false);
    }

    fail(reason) {
        this.result = { success: false, reason, orders: this.orders };
        super.fail(reason);
    }
}

export const buyOrderToSacks = new BuyOrderToSacks();

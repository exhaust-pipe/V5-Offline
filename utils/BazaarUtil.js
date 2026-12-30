import { expectGui } from './player/ExpectedActions';
import { clickSlot, closeInventory, getGuiName } from './player/Inventory';
import { clickTradeSlot } from './player/TradeSync';
import { setSignLine } from './Sign';
import { farmingDelays } from '../modules/farming/FarmingDelays';

const TIMEOUT = 10_000;

class BazaarUtil {
    constructor() {
        this.state = 'idle';
        this.callback = null;
        this.deadline = 0;
        this.waitUntil = 0;
        this.confirmSlot = -1;
        this.tickRegister = register('tick', () => this.tick()).unregister();
    }

    buy(itemName, count, maxPrice, callback) {
        const name = this.clean(itemName);
        const amount = String(count ?? '').trim();
        if (this.state !== 'idle' || !name || !amount) {
            if (typeof callback === 'function') callback(false);
            return false;
        }

        this.itemName = name;
        this.amount = amount;
        this.maxPrice = Number(maxPrice);
        this.callback = callback;
        this.isBuying = () => this.callback === callback && this.state !== 'idle';
        expectGui(/\bBazaar\b/i, this.isBuying);
        ChatLib.command(`bz ${itemName}`);
        this.setState('bazaar');
        return true;
    }

    cancel() {
        if (this.state !== 'idle') this.finish(false);
    }

    tick() {
        if (this.state === 'idle' || Date.now() < this.waitUntil) return;
        if (Date.now() >= this.deadline) return this.finish(false);

        switch (this.state) {
            case 'bazaar': {
                if (!this.clean(getGuiName()).includes('bazaar')) return;
                const slot = this.findSlot(this.itemName, 10, 42);
                if (slot === -1) return;
                expectGui((title) => this.clean(title).includes(this.itemName), this.isBuying);
                if (!clickSlot(slot)) return this.finish(false);
                this.setState('buy instantly');
                return;
            }
            case 'buy instantly':
                return this.clickNamed('Buy Instantly', 'custom amount', /\b(?:Buy Instantly|Instant Buy|How many do you want)\b/i);
            case 'custom amount':
                return this.clickNamed('Custom Amount', 'sign', 'SignEditScreen');
            case 'sign':
                if (!this.isSignOpen()) return;
                setSignLine(1, this.amount);
                expectGui(/\b(?:Confirm Instant Buy|Buy Instantly|Instant Buy)\b/i, this.isBuying);
                Client.currentGui.close();
                this.setState('confirm amount');
                return;
            case 'confirm amount': {
                const slot = this.findSlot('Custom Amount');
                if (slot === -1) return;
                const price = this.getSlotPrice(slot);
                if (!Number.isFinite(price)) return;
                if (!Number.isFinite(this.maxPrice) || price > this.maxPrice) return this.finish(false);
                this.confirmSlot = slot;
                if (!clickTradeSlot(slot, { receive: [this.itemName] })) return this.finish(false);
                this.setState('warning', 500);
                return;
            }
            case 'warning':
                if (this.isSlotNamed(this.confirmSlot, 'Warning')) {
                    this.setState('warning change');
                    return;
                }
                closeInventory();
                return this.finish(true);
            case 'warning change':
                if (this.isSlotNamed(this.confirmSlot, 'Warning')) return;
                if (!clickTradeSlot(this.confirmSlot, { receive: [this.itemName] })) return this.finish(false);
                return this.finish(true);
        }
    }

    clickNamed(name, nextState, menu) {
        const slot = this.findSlot(name);
        if (slot === -1) return false;
        expectGui(menu, this.isBuying);
        if (!clickSlot(slot)) return false;
        this.setState(nextState);
        return true;
    }

    findSlot(name, from = 0, to = Number.MAX_SAFE_INTEGER) {
        const container = Player.getContainer();
        if (!container) return -1;

        const last = Math.min(to, container.getItems().length - 1);
        for (let slot = from; slot <= last; slot++) {
            if (this.clean(container.getStackInSlot(slot)?.getName?.()) === this.clean(name)) return slot;
        }
        return -1;
    }

    isSlotNamed(slot, name) {
        return slot >= 0 && this.clean(Player.getContainer()?.getStackInSlot(slot)?.getName?.()) === this.clean(name);
    }

    getSlotPrice(slot) {
        const lore = Player.getContainer()?.getStackInSlot(slot)?.getLore?.() || [];
        const line = lore.map((value) => ChatLib.removeFormatting(String(value)).trim()).find((value) => value.match(/^price:\s*[\d,.]+/i));
        return Number(line?.match(/[\d,.]+/)?.[0]?.replace(/,/g, ''));
    }

    isSignOpen() {
        return Client.currentGui?.getClassName?.().includes('Sign') || false;
    }

    clean(name) {
        return ChatLib.removeFormatting(String(name ?? ''))
            .trim()
            .toLowerCase();
    }

    setState(state, delay = farmingDelays.random('bazaarAction')) {
        this.state = state;
        this.deadline = Date.now() + TIMEOUT;
        this.waitUntil = Date.now() + delay;
        this.tickRegister.register();
    }

    finish(success) {
        const callback = this.callback;
        this.state = 'idle';
        this.callback = null;
        this.isBuying = null;
        this.confirmSlot = -1;
        this.tickRegister.unregister();
        if (Client.isInGui()) closeInventory();
        if (typeof callback === 'function') callback(success);
    }
}

export const bazaarUtil = new BazaarUtil();

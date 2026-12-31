import { clickMenuSlot, clickTradeSlot, closeInventory, recordBazaarProgress, sendCommand } from '../../../utils/player/Actions';
import { findFirstItem, getGuiName } from '../../../utils/player/Inventory';
import { farmingDelays } from '../FarmingDelays';

const TARGETS = [
    'Atmospheric Filter',
    'Squeaky Toy',
    'Beady Eyes',
    'Clipped Wings',
    'Overclocker',
    'Mantid Claw',
    'Flowering Bouquet',
    'Bookworm',
    'Chirping Stereo',
    'Firefly',
    'Capsule',
    'Vinyl',
    'Wriggling Larva',
    'Quickdraw',
    'Rarefinder',
    'Chum',
    'Rune',
];
const MIN_FREE_SLOTS = 14;
const TIMEOUT_MS = 10_000;

class AutoSell {
    shouldRun() {
        const items = Player.getInventory().getItems();
        return items.filter((i) => !i).length < MIN_FREE_SLOTS;
    }

    start() {
        this.startedAt = Date.now();
        this.nextActionAt = 0;
        this.state = 'trades';
        const trading = () => this.state === 'trades' && this.trading === trading;
        this.trading = trading;
        this.soldSlot = null;
    }

    stop() {
        if (this.state) this.finish();
    }

    finish() {
        this.state = null;
        closeInventory();
        return true;
    }

    tick() {
        if (!this.state) return true;
        if (Date.now() - this.startedAt >= TIMEOUT_MS) return this.finish();
        if (Date.now() < this.nextActionAt) return;

        switch (this.state) {
            case 'trades': {
                if (getGuiName() !== 'Trades') {
                    sendCommand('trades', this.trading);
                    this.nextActionAt = Date.now() + 1000;
                    return;
                }

                const items = Player.getContainer()?.getItems();
                if (!items || items.length <= 54) return;
                if (this.soldSlot !== null && !items[this.soldSlot]) recordBazaarProgress(this.trading, 'trades');
                this.soldSlot = null;
                for (let i = 54; i < items.length; i++) {
                    const item = items[i];
                    if (item && TARGETS.some((name) => ChatLib.removeFormatting(String(item.getName())).includes(name))) {
                        if (clickTradeSlot(i, { sellSlot: true })) this.soldSlot = i;
                        this.nextActionAt = Date.now() + farmingDelays.random('visitorAutoSell');
                        return;
                    }
                }

                if (this.shouldRun()) {
                    this.state = 'bazaar';
                    closeInventory();
                    this.nextActionAt = Date.now() + 1000;
                    return;
                }

                return this.finish();
            }
            case 'bazaar': {
                if (
                    !String(getGuiName() || '')
                        .toLowerCase()
                        .includes('bazaar')
                ) {
                    sendCommand('bz', () => this.state === 'bazaar');
                    this.nextActionAt = Date.now() + 1000;
                    return;
                }

                const slot = findFirstItem(Player.getContainer(), 'Sell Inventory Now');
                if (slot < 0) return;
                if (!clickMenuSlot(slot, () => !!this.state, /\b(?:Confirm (?:Instant )?Sell|Sell Inventory|Selling whole inventory)\b/i)) return;
                this.state = 'selling whole inventory';
                this.nextActionAt = Date.now() + farmingDelays.random('bazaarAction');
                return;
            }
            case 'selling whole inventory': {
                const slot = findFirstItem(Player.getContainer(), 'Selling whole inventory');
                if (slot < 0 || !clickTradeSlot(slot, { sellAll: true })) return;

                this.state = 'closing inventory';
                this.nextActionAt = Date.now() + 10 * 50;
                return;
            }
            case 'closing inventory':
                return this.finish();
        }
    }
}

export const autoSell = new AutoSell();

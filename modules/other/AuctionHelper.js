import { clickItem, clickMenuSlot } from '../../utils/player/Actions';
import { ModuleBase } from '../../utils/ModuleBase';
import { findFirstItem, getGuiName } from '../../utils/player/Inventory';

class AuctionHelper extends ModuleBase {
    constructor() {
        super({
            name: 'Auction Helper',
            subcategory: 'Other',
            description: 'Automatically sets BIN auctions to two days and confirms them.',
            showEnabledToggle: false,
        });

        this.auto2Day = false;
        this.quickCreate = false;
        this.selectingDuration = false;
        this.lastBinConfirmAt = 0;

        this.addToggle('Auto 2 Day', (value) => {
            this.auto2Day = !!value;
            if (!this.auto2Day) this.selectingDuration = false;
        });
        this.addToggle('Quick Create', (value) => {
            this.quickCreate = !!value;
            if (!this.quickCreate) this.lastBinConfirmAt = 0;
        });
        register('worldUnload', () => {
            this.selectingDuration = false;
            this.lastBinConfirmAt = 0;
        });
        this.when(
            () => this.auto2Day || this.quickCreate,
            'tick',
            () => this.onTick()
        );
    }

    onTick() {
        const guiName = getGuiName();

        if (this.auto2Day) {
            if (guiName === 'Create BIN Auction' && clickItem('Duration: 6 Hours', false, 'LEFT', true, true)) {
                this.selectingDuration = true;
            } else if (this.selectingDuration && guiName) {
                const slot = findFirstItem(Player.getContainer(), '2 Days', true);
                if (slot >= 0 && clickMenuSlot(slot, () => this.auto2Day, /^Create BIN Auction$/)) this.selectingDuration = false;
            }
        }

        if (!this.quickCreate) return;
        if (guiName === 'Confirm BIN Auction') {
            const slot = findFirstItem(Player.getContainer(), 'Confirm BIN Auction', true);
            if (slot >= 0 && clickMenuSlot(slot, () => this.quickCreate, /^BIN Auction View$/)) this.lastBinConfirmAt = Date.now();
        } else if (guiName === 'BIN Auction View' && Date.now() - this.lastBinConfirmAt < 1000) {
            clickItem('Go Back', false, 'LEFT', true, true);
        }
    }
}

new AuctionHelper();

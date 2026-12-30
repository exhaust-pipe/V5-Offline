import { ModuleBase } from '../../utils/ModuleBase';
import { expectGui } from '../../utils/player/ExpectedActions';
import { clickSlot, closeInventory, getGuiName } from '../../utils/player/Inventory';
import { ScheduleTask } from '../../utils/ScheduleTask';
import { farmingDelays } from './FarmingDelays';

const LOADOUT_SLOTS = [14, 15, 16, 23, 24, 25, 32, 33, 34, 41, 42, 43];

class LoadoutHandler extends ModuleBase {
    constructor() {
        super({
            name: 'Loadout Settings',
            subcategory: 'Farming',
            description: 'Loadouts used while farming.',
            showEnabledToggle: false,
        });

        this.farmingSlot = 1;
        this.pestSpawningSlot = 1;
        this.pestKillingSlot = 1;
        this.visitorSlot = 1;
        this.pestSpawnSwapCooldown = 140;
        this.stop();

        this.addSlider('Farming Loadout Slot', 1, 12, this.farmingSlot, (value) => (this.farmingSlot = Math.round(value)));
        this.addSlider('Pest Spawning Loadout Slot', 1, 12, this.pestSpawningSlot, (value) => (this.pestSpawningSlot = Math.round(value)));
        this.addSlider('Pest Killing Loadout Slot', 1, 12, this.pestKillingSlot, (value) => (this.pestKillingSlot = Math.round(value)));
        this.addSlider('Visitor Loadout Slot', 1, 12, this.visitorSlot, (value) => (this.visitorSlot = Math.round(value)));
        this.addSlider(
            'Pest Spawn Swap Cooldown',
            0,
            300,
            this.pestSpawnSwapCooldown,
            (value) => (this.pestSpawnSwapCooldown = Math.round(value)),
            'Switches to the pest spawning loadout at or below this cooldown in seconds.'
        );
        this.when(
            () => this.targetSlot !== null,
            'tick',
            () => this.tick()
        );
    }

    stop() {
        this.currentSlot = null;
        this.targetSlot = null;
        this.switching = null;
    }

    select(slot) {
        if ([this.farmingSlot, this.pestSpawningSlot, this.pestKillingSlot, this.visitorSlot].every((loadoutSlot) => loadoutSlot === 1)) return true;
        if (this.switching) return false;
        if (slot === this.currentSlot && this.targetSlot === null) return true;
        if (this.targetSlot !== slot) {
            this.targetSlot = slot;
            if (!getGuiName()?.includes('(1/3) Loadouts')) {
                expectGui(/\(1\/3\) Loadouts/i, () => this.targetSlot !== null || !!this.switching);
                ChatLib.command('loadouts');
            }
        }
        return false;
    }

    tick() {
        if (this.targetSlot === null || !getGuiName()?.includes('(1/3) Loadouts')) return;
        if (!clickSlot(LOADOUT_SLOTS[this.targetSlot - 1])) return;
        this.currentSlot = this.targetSlot;
        this.targetSlot = null;
        const swap = (this.switching = {});
        ScheduleTask(5, () => {
            if (this.switching !== swap) return;
            if (getGuiName()?.includes('(1/3) Loadouts')) closeInventory();
            ScheduleTask(farmingDelays.ticks('postSwap'), () => {
                if (this.switching === swap) this.switching = null;
            });
        });
    }
}

export const loadoutHandler = new LoadoutHandler();

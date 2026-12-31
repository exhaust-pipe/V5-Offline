import { isDirectExit, isMovementCorrection } from '../../utils/MacroIntensity';
import { ModuleBase } from '../../utils/ModuleBase';
import { fastDistance } from '../../utils/Math';
import { clickItem, clickSlot, closeInventory, recordMenuProgress, sendCommand, useItem } from '../../utils/player/Actions';
import { getGuiName } from '../../utils/player/Inventory';
import Pathfinder from '../../utils/pathfinder/PathFinder';
import { Rotations } from '../../utils/player/Rotations';
import { area } from '../../utils/Utils';

class ExcavatorMacro extends ModuleBase {
    constructor() {
        super({
            name: 'Excavator Macro',
            subcategory: 'Mining',
            description: 'Automatically gets glacite powder from the Fossil Excavator using suspicious scrap.',
            tooltip: 'Glacite Powder Macro',
            theme: '#c4682b',
            autoDisableOnWorldUnload: false,
            isMacro: true,
        });

        this.bindToggleKey();

        this.NODELAY = false;
        this.TICKDELAY = 0;

        this.addToggle(
            'No delay',
            (v) => {
                this.NODELAY = v;
            },
            'Ignores tick delay and clicks as soon as possible'
        );

        this.addSlider(
            'Tick delay',
            1,
            10,
            5,
            (v) => {
                this.TICKDELAY = v;
            },
            'Amount of ticks until the player can click again'
        );

        this.STATES = {
            WAITING: 0,
            OPENING: 1,
            SETUP: 2,
            EXCAVATING: 3,
        };

        this.state = this.STATES.OPENING;

        this.inExcavator = false;
        this.tickCount = this.TICKDELAY || 0;
        this.blacklistedSlots = new Map();
        this.warpCooldownTicks = 0;

        this.createOverlay([
            {
                title: 'Status',
                data: {
                    State: () => Object.keys(this.STATES).find((key) => this.STATES[key] === this.state) || 'Unknown',
                },
            },
        ]);

        this.on('worldUnload', () => this.resetExcavator(this.STATES.OPENING));
        this.on('tick', () => {
            if (this.serverRestartHandled || !World.isLoaded() || !Player.getPlayer()) return;
            this.updateBlacklistedSlots();

            if (this.handleAutoTravel()) {
                return;
            }

            if (this.inExcavator) {
                if (getGuiName() !== 'Fossil Excavator') {
                    this.message('Excavator closed.');
                    this.toggle(false);
                    return;
                }
            }

            switch (this.state) {
                case this.STATES.OPENING:
                    if (Player.lookingAt() instanceof Entity && !this.inExcavator) {
                        useItem(this, /^Fossil Excavator$/);
                        this.state = this.STATES.SETUP;
                    } else {
                        if (Rotations.active) return;
                        Rotations.lookAtVector([19, 120 + 1, 227]);
                    }

                    break;
                case this.STATES.SETUP:
                    if (getGuiName() !== 'Fossil Excavator') return;
                    this.inExcavator = true;

                    if (!this.clickDelay()) return;
                    clickItem('Start Excavator', true, 'MIDDLE');
                    this.state = this.STATES.EXCAVATING;
                    break;
                case this.STATES.EXCAVATING:
                    if (getGuiName() !== 'Fossil Excavator') return;

                    const brownSlots = [];
                    const container = Player.getContainer();
                    if (!container) return;
                    for (let i = 0; i < 54; i++) {
                        if (this.isSlotBlacklisted(i)) continue;

                        let slot = container.getStackInSlot(i);

                        if (slot?.type?.getRegistryName()?.includes('black_stained')) {
                            this.state = this.STATES.SETUP;
                            return;
                        }

                        if (slot?.type?.getRegistryName()?.includes('yellow_stained')) {
                            closeInventory();
                            this.inExcavator = false;
                            this.state = this.STATES.OPENING;
                            return;
                        }

                        if (slot?.type?.getRegistryName()?.includes('lime_stained')) {
                            if (!this.clickDelay()) return;
                            if (clickSlot(i)) this.blacklistSlot(i, 10, 'lime_stained');
                            return;
                        }

                        if (slot?.type?.getRegistryName()?.includes('brown_stained')) brownSlots.push(i);
                    }

                    if (brownSlots.length > 0) {
                        const randomBrownSlot = brownSlots[Math.floor(Math.random() * brownSlots.length)];

                        if (!this.clickDelay()) return;

                        if (clickSlot(randomBrownSlot)) this.blacklistSlot(randomBrownSlot, 10, 'brown_stained');
                        return;
                    }
                    break;
            }
        });
    }

    onFailsafeTrigger(event) {
        if (!this.enabled || event.scope !== 'global') return;
        const atExcavator = this.state === this.STATES.SETUP || this.inExcavator;
        if (isDirectExit(event) || event.type === 'Repeated Death' || (atExcavator && isMovementCorrection(event))) {
            this.stopForFailsafe(event.reason, event.type);
        }
    }

    onServerRestart() {
        if (area() !== 'Dwarven Mines') return false;
        this.resetExcavator(this.STATES.OPENING);
        if (Client.isInGui()) closeInventory();
        return 'warp hub';
    }

    handleAutoTravel() {
        if (area() !== 'Dwarven Mines') {
            if (Player.getContainer()) closeInventory();
            if (Pathfinder.isPathing()) Pathfinder.resetPath();
            Rotations.stop();

            if (this.warpCooldownTicks > 0) {
                this.warpCooldownTicks--;
                return true;
            }

            sendCommand('warp camp');
            this.warpCooldownTicks = 70;
            return true;
        }

        this.warpCooldownTicks = 0;

        const distance = fastDistance(Player.getX(), Player.getY(), Player.getZ(), 19, 120, 227);

        if (distance > 3) {
            if (Player.getContainer()) closeInventory();
            Rotations.stop();

            if (!Pathfinder.isPathing()) {
                Pathfinder.resetPath();
                Pathfinder.findPath(
                    [[19, 120, 227]],
                    this.guardCallback(() => {
                        this.state = this.STATES.OPENING;
                    })
                );
            }
            return true;
        }

        return false;
    }

    updateBlacklistedSlots() {
        for (const [slot, entry] of this.blacklistedSlots) {
            if (--entry.ticks > 0) continue;
            this.blacklistedSlots.delete(slot);
            if (!this.inExcavator || !entry.screen || !entry.screen.equals(Client.currentGui.get())) continue;
            const type = Player.getContainer()?.getStackInSlot(slot)?.type?.getRegistryName();
            if (type?.includes('stained') && !type.includes(entry.color)) recordMenuProgress(this);
        }
    }

    isSlotBlacklisted(slot) {
        return this.blacklistedSlots.has(slot);
    }

    blacklistSlot(slot, ticks, color) {
        this.blacklistedSlots.set(slot, { ticks, color, screen: Client.currentGui.get() });
    }

    clickDelay() {
        if (this.NODELAY) return true;

        if (this.tickCount > 0) {
            this.tickCount--;
            return false;
        }

        this.tickCount = this.TICKDELAY;
        return true;
    }

    onEnable() {
        this.message('&aEnabled');
        this.state = this.STATES.OPENING;
        this.warpCooldownTicks = 0;
    }

    resetExcavator(state) {
        this.state = state;
        this.inExcavator = false;
        this.blacklistedSlots.clear();
        this.tickCount = this.TICKDELAY;
        Pathfinder.resetPath();
        Rotations.stop();
    }

    onDisable() {
        this.message('&cDisabled');
        this.resetExcavator(this.STATES.WAITING);
    }
}

new ExcavatorMacro();

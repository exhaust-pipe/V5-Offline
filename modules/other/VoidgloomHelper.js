import { ArmorStandEntity } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { setItemSlot, useItem } from '../../utils/player/Actions';
import { slayerOwner } from '../../utils/slayer/GenericSlayerBoss';
import { isSlayerRunning } from '../../utils/slayer/SlayerMacro';
import { currentDeployable, deployableReady, findDeployableSlot, watchDeployables } from '../../utils/slayer/SlayerDeployable';
import { pauseMelee, SOULCRY_COOLDOWN_MS, soulcrySlot } from '../../utils/slayer/SlayerItems';

const ACTION = {
    IDLE: 'idle',
    USE: 'use',
    RETURN: 'return',
};

const FEATURE = {
    SOULCRY: 'soulcry',
    DEPLOY: 'deploy',
};

const HELD_ITEM_SWAP_BLACKLIST = ['ragnarock'];

class VoidgloomHelper extends ModuleBase {
    constructor() {
        super({
            name: 'Voidgloom Helper',
            subcategory: 'Other',
            description: 'Auto soulcry + deployables for Enderman Slayer. You must toggle with keybind!',
            tooltip: 'meow',
            showEnabledToggle: false,
            autoDisableOnWorldUnload: true,
        });
        this.bindToggleKey();

        this.lastSoulcry = 0;
        this.swapBackSlot = -1;
        this.targetSlot = -1;
        this.currentFeature = null;
        this.actionPhase = ACTION.IDLE;
        this.actionToken = 0;
        this.pendingDeploy = false;
        this.bossActive = false;
        this.lastOwnStandSeen = 0;
        this.enableSoulcry = true;
        this.soulcryBossOnly = false;
        this.enableDeploy = true;

        this.addToggle(
            'Auto Soulcry',
            (value) => {
                this.enableSoulcry = !!value;
                if (!this.enableSoulcry && this.currentFeature === FEATURE.SOULCRY) this.resetAction();
            },
            'Automatically uses soulcry with katana',
            true
        );

        this.addToggle(
            'Boss Only Soulcry',
            (value) => {
                this.soulcryBossOnly = !!value;
                if (this.soulcryBossOnly && !this.bossActive && this.currentFeature === FEATURE.SOULCRY) this.resetAction();
            },
            'Only auto soulcry while your Voidgloom boss is active',
            false
        );

        this.addToggle(
            'Auto Deployable',
            (value) => {
                this.enableDeploy = !!value;
                if (!this.enableDeploy) {
                    this.pendingDeploy = false;
                    if (this.currentFeature === FEATURE.DEPLOY) this.resetAction();
                }
            },
            'Deploy a Power Orb or Flare on boss spawn if your last one no longer covers you',
            true
        );

        watchDeployables(this, () => this.enableDeploy && !isSlayerRunning());
        this.on('tick', () => this.handleTick());
        this.on('step', () => this.detectBossSpawn()).setDelay(1);
    }

    detectBossSpawn() {
        if (!this.enableDeploy) {
            this.pendingDeploy = false;
        }

        if (isSlayerRunning()) return;
        const now = Date.now();
        const stands = World.getAllEntitiesOfType(ArmorStandEntity);
        const player = Player.getName().toLowerCase();
        const detected = stands.some((stand) => slayerOwner(ChatLib.removeFormatting(stand.getName())) === player);

        if (detected) {
            this.lastOwnStandSeen = now;
            if (!this.bossActive && this.enableDeploy) this.pendingDeploy = true;
            this.bossActive = true;
        }

        if (this.bossActive && now - this.lastOwnStandSeen > 5000) {
            this.bossActive = false;
            this.pendingDeploy = false;
        }
    }

    handleTick() {
        if (isSlayerRunning()) {
            this.resetAction();
            this.pendingDeploy = false;
            this.bossActive = false;
            return;
        }
        if (!this.enableDeploy) {
            this.pendingDeploy = false;
        }

        if (this.actionPhase !== ACTION.IDLE) {
            this.progressAction();
            return;
        }

        const now = Date.now();
        const area = this.pendingDeploy && currentDeployable(now);
        if (area && area.coversPlayer()) this.pendingDeploy = false;
        if (this.isHoldingBlacklistedItem()) return;

        if (this.pendingDeploy && deployableReady(now)) {
            const deploySlot = findDeployableSlot();
            if (deploySlot !== -1) {
                this.message('Boss detected! Deploying orb/flare.');
                this.beginAction(FEATURE.DEPLOY, deploySlot);
            } else {
                this.pendingDeploy = false;
            }
            return;
        }

        if (!this.enableSoulcry || (this.soulcryBossOnly && !this.bossActive) || now - this.lastSoulcry < SOULCRY_COOLDOWN_MS) return;
        const katanaSlot = soulcrySlot();
        if (katanaSlot !== -1) this.beginAction(FEATURE.SOULCRY, katanaSlot);
    }

    progressAction() {
        if (this.targetSlot === -1) {
            this.resetAction();
            return;
        }

        if ((this.currentFeature === FEATURE.SOULCRY && !this.enableSoulcry) || (this.currentFeature === FEATURE.DEPLOY && !this.enableDeploy)) {
            this.resetAction();
            return;
        }

        if (this.currentFeature === FEATURE.SOULCRY && this.soulcryBossOnly && !this.bossActive) {
            this.resetAction();
            return;
        }

        switch (this.actionPhase) {
            case ACTION.USE:
                pauseMelee();
                if (Player.getHeldItemIndex() !== this.targetSlot) {
                    this.queueSlot(this.targetSlot);
                    return;
                }
                if (this.currentFeature === FEATURE.SOULCRY) this.lastSoulcry = Date.now();
                if (this.currentFeature === FEATURE.DEPLOY) {
                    this.pendingDeploy = false;
                    if (!this.bossActive || !deployableReady(Date.now()) || findDeployableSlot() !== this.targetSlot) {
                        this.actionPhase = ACTION.RETURN;
                        return;
                    }
                }

                useItem();
                this.actionPhase = ACTION.RETURN;
                break;
            case ACTION.RETURN:
                if (this.swapBackSlot !== -1 && this.swapBackSlot !== Player.getHeldItemIndex()) {
                    this.queueSlot(this.swapBackSlot);
                    return;
                }
                this.resetAction();
                break;
            default:
                this.resetAction();
                break;
        }
    }

    queueSlot(slot) {
        const token = this.actionToken;
        const phase = this.actionPhase;
        setItemSlot(
            slot,
            this.guardCallback(() => this.actionToken === token && this.actionPhase === phase && !isSlayerRunning())
        );
    }

    beginAction(feature, slot) {
        if (this.actionPhase !== ACTION.IDLE) return;
        this.actionToken++;
        this.currentFeature = feature;
        this.targetSlot = slot;
        this.swapBackSlot = Player.getHeldItemIndex();
        this.actionPhase = ACTION.USE;
    }

    resetAction() {
        this.actionPhase = ACTION.IDLE;
        this.currentFeature = null;
        this.targetSlot = -1;
        this.swapBackSlot = -1;
    }

    isHoldingBlacklistedItem() {
        const heldName = ChatLib.removeFormatting(Player.getHeldItem()?.getName?.() ?? '').toLowerCase();
        return HELD_ITEM_SWAP_BLACKLIST.some((name) => heldName.includes(name));
    }

    onEnable() {
        this.message('&aEnabled');
    }

    onDisable() {
        this.message('&cDisabled');
        this.resetAction();
        this.pendingDeploy = false;
        this.bossActive = false;
        this.lastOwnStandSeen = 0;
    }
}

new VoidgloomHelper();

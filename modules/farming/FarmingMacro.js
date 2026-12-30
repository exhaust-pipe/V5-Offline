import { ModuleBase } from '../../utils/ModuleBase';
import { getAngleDifference } from '../../utils/Math';
import { Mousemat } from '../../utils/player/Mousemat';
import { Rotations } from '../../utils/player/Rotations';
import { ScheduleTask } from '../../utils/ScheduleTask';
import { getArea, getPestCooldown, getTabListNames, stripTabFormatting } from '../../utils/TabListUtils';
import { regrab, ungrab } from '../../utils/Ungrab';
import { getConfigFile, getGardenPestStatus, randomInt, writeConfigFile } from '../../utils/Utils';
import { ensureHeldSlot, findItemInHotbar, getGuiName, setItemSlot, toolId } from '../../utils/player/Inventory';
import { observeBlockUpdates } from '../../failsafes/BlockUpdates';
import { farmingSettings } from './FarmingSettings';
import { farmingDelays } from './FarmingDelays';
import { rewarpHandler } from './rewarp/RewarpHandler';
import { rewarpSettings } from './rewarp/RewarpSettings';
import { getNearbyPest } from '../visuals/PestESP';
import { loadoutHandler } from './LoadoutHandler';
import { registerSkyblockEvent } from '../../utils/SkyblockEvents';

const MAX_PEST_TRACK_DISTANCE = 14;
const PEST_STALL_GRACE_TICKS = 20;
const GUI_RESUME_GRACE_TICKS = 5;
const SPRAY_CHECK_COOLDOWN_MS = 5_000;
const SPRAY_RESTORE_DELAY_TICKS = 3;
const TAB_CHECK_GRACE_MS = 5_000;
const HARVEST_TIMEOUT_TICKS = 160;
const CROPS =
    /^minecraft:(?:wheat|carrots|potatoes|beetroots|nether_wart|melon|pumpkin|cocoa|cactus|sugar_cane|red_mushroom|brown_mushroom|dandelion|poppy|sunflower)$/;
const FARMING = 'Farming';
const PEST = 'Pest';
const RESTORING_PEST = 'Restoring Pest';
const REWARPING = 'Rewarping';

export class FarmingMacro extends ModuleBase {
    state = null;
    lastDirection = null;
    yaw = 0;
    leftYaw = 0;
    laneChanging = false;
    ignoreTicks = 0;

    constructor(options, commandPrefix) {
        super({ subcategory: 'Farming', isMacro: true, ...options, autoDisableOnWorldUnload: true });

        this.pointsPath = `FarmingMacro/${commandPrefix.replaceAll(' ', '_')}_points.json`;
        this.points = getConfigFile(this.pointsPath) || {};

        this.bindToggleKey();
        const rewarpStart = this.addButton('Set Rewarp Start', () => this.saveRewarpPoint('start'), 'Stand at the position reached by the rewarp command.');
        const rewarpEnd = this.addButton('Set Rewarp End', () => this.saveRewarpPoint('end'), 'Stand at the farm endpoint that should trigger a rewarp.');
        rewarpSettings.addRewarpButtons(rewarpStart, rewarpEnd);
        this.createOverlay([
            {
                title: 'Status',
                data: { State: () => (this.mode === FARMING ? this.state : this.mode) },
            },
        ]);

        this.on('tick', () => {
            this.harvesting = false;
            this.handleTick();
            if (!this.harvesting) this.harvest = null;
        });
        this.on('playerInteract', (action, block, event) => {
            if (!this.harvest || action.getName() !== 'AttackBlock' || event.isCancelled() || !CROPS.test(block.getType().getRegistryName())) return;
            const pending = this.harvest.pending;
            pending.set(`${block.x},${block.y},${block.z}`, block.getState());
            if (pending.size > 64) pending.delete(pending.keys().next().value);
        });
        observeBlockUpdates(
            this,
            () => this.harvest,
            (pos, state) => this.confirmHarvest(pos, state)
        );
        registerSkyblockEvent('sprayonatorunavailable', () => {
            if (this.enabled && farmingSettings.useSprayonator) this.sprayonatorUnavailable = true;
        });
    }

    onEnable() {
        if ((farmingSettings.killNearbyPests || rewarpSettings.pestKiller) && findItemInHotbar('Vacuum') < 0) {
            this.message('&cNo Vacuum found in hotbar.');
            this.toggle(false);
            return;
        }
        if (!rewarpSettings.looping) {
            if (!this.isPoint(this.points.start) || !this.isPoint(this.points.end)) {
                this.message('Set both Rewarp points before enabling Rewarp mode.');
                this.toggle(false);
                return;
            }
            if (this.rewarpPointsOverlap()) {
                this.message('Rewarp start/end overlap detected. Ensure the points are set correctly.');
                this.toggle(false);
                return;
            }
        }
        this.farmingRotation = null;
        this.mousematTarget = null;
        this.nextSprayCheckAt = 0;
        this.sprayonatorUnavailable = false;
        this.sprayonatorAction = null;
        this.mode = FARMING;
        this.guiPaused = false;
        this.stallGraceTicks = 0;
        ungrab();
        this.startDelayTicks = 1;
        const player = Player.getPlayer();
        if (!player) return;

        this.farmingSlot = Player.getHeldItemIndex();
        const held = Player.getHeldItem();
        this.farmingTool = /(?:_hoe|_axe|_sword|:shears)$/.test(held?.getType()?.getRegistryName()) ? toolId(held) : null;
        loadoutHandler.select(getPestCooldown() <= loadoutHandler.pestSpawnSwapCooldown ? loadoutHandler.pestSpawningSlot : loadoutHandler.farmingSlot);
        this.startFarming(player);
    }

    onDisable() {
        this.harvest = null;
        loadoutHandler.stop();
        rewarpHandler.stop();
        Mousemat.stop();
        Rotations.stop();
        Client.unpressKeys();
        regrab();
        this.mode = FARMING;
        this.pestTarget = null;
        this.pendingPestResume = null;
        this.pestRotation = null;
        this.pestFarmState = null;
        this.stallGraceTicks = 0;
        if (this.sprayonatorAction && Player.getPlayer()) ensureHeldSlot(this.sprayonatorOriginalSlot);
        this.sprayonatorAction = null;
        farmingSettings.restoreSlot();
    }

    handleTick() {
        if (this.startDelayTicks > 0) {
            this.startDelayTicks--;
            return;
        }

        const player = Player.getPlayer();
        if (!player) return;

        const inGui = Client.isInGui() && !(this.mode === REWARPING && rewarpHandler.expectsGui);
        const expected =
            inGui &&
            ((Mousemat.active && String(Client.currentGui?.getClassName?.()).includes('Sign')) ||
                ((loadoutHandler.switching || loadoutHandler.targetSlot !== null) && getGuiName()?.includes('(1/3) Loadouts')));
        this.checkUnexpectedGui(inGui && !expected && !Client.isInChat());
        if (!this.enabled) return;
        if (inGui && !this.guiPaused) Client.unpressKeys();
        this.guiPaused = inGui;
        if (inGui) {
            this.stationaryTicks = 0;
            this.stallGraceTicks = Math.max(this.stallGraceTicks, GUI_RESUME_GRACE_TICKS);
            return;
        }
        if (Mousemat.active) return;

        switch (this.mode) {
            case FARMING:
                return this.handleFarming(player);
            case PEST:
                return this.handlePest(player);
            case RESTORING_PEST: {
                const resume = this.pendingPestResume;
                if (resume && !Rotations.active) {
                    if (farmingSettings.useMousemat) this.pendingPestResume = null;
                    if (!this.rotateTo(this.pestRotation.yaw, this.pestRotation.pitch, resume)) resume();
                }
                return Client.unpressKeys();
            }
            case REWARPING:
                return rewarpHandler.tick(player);
        }
    }

    handleFarming(player) {
        if (loadoutHandler.switching) return Client.unpressKeys();
        if (this.sprayonatorAction) return;
        if (farmingSettings.killNearbyPests && !rewarpSettings.pestKiller && this.handlePest(player)) return;

        const looping = rewarpSettings.looping;
        const hybrid = rewarpSettings.hybrid;
        if (rewarpSettings.pestKiller && getGardenPestStatus().gardenPests >= rewarpSettings.pestThreshold) {
            const pestColumnClear = this.isPestColumnClear(player);
            if (looping || hybrid || pestColumnClear) {
                const returnPoint = { x: player.getX(), y: player.getY(), z: player.getZ() };
                if (looping || hybrid) ChatLib.command('sethome');
                return this.beginRewarp(returnPoint, true);
            }
        }
        if (!looping && this.isAtPoint(player, this.points.end)) {
            return this.beginRewarp(this.points.start, rewarpSettings.pestKiller && getGardenPestStatus().gardenPests >= rewarpSettings.pestThreshold);
        }
        if (looping && this.shouldRunBarnTasks()) {
            if (rewarpSettings.shouldRunVisitorMacro() || rewarpSettings.philipContactMethod === 'Pathfind') ChatLib.command('sethome');
            return this.beginRewarp({ x: player.getX(), y: player.getY(), z: player.getZ() });
        }

        const slot = getPestCooldown() <= loadoutHandler.pestSpawnSwapCooldown ? loadoutHandler.pestSpawningSlot : loadoutHandler.farmingSlot;
        if (!loadoutHandler.select(slot)) return Client.unpressKeys();

        if (this.trySprayonator()) return;

        const originalSlot = Player.getHeldItemIndex() === this.farmingSlot;
        const valid = !originalSlot || !this.farmingTool || !this.isFailsafeEnabled('Item Change') || toolId(Player.getHeldItem()) === this.farmingTool;
        if (this.checkFailsafeTool(valid, 'Farming tool changed in its original slot')) return Client.unpressKeys();
        if (Rotations.active) return this.hold();

        if (player.getAbilities().flying) return this.hold('shift');

        if (this.stallGraceTicks > 0) {
            this.stallGraceTicks--;
            this.updatePosition(player);
            return this.invokeFarmState();
        }
        const moved = Math.hypot(player.getX() - this.previousTickX, player.getZ() - this.previousTickZ);
        this.updateFarmState(player);
        if (!this.enabled || Mousemat.active) return;
        this.invokeFarmState();
        if (
            !originalSlot ||
            moved < 0.01 ||
            moved > 1 ||
            !player.onGround() ||
            this.laneChanging ||
            this.ignoreTicks > 0 ||
            this.state === 'Switching lane' ||
            this.state === 'Rotating' ||
            !Client.isKeyDown('leftclick')
        )
            return;
        if (!this.isFailsafeEnabled('Low BPS') || !/^(?:The )?Garden$/.test(getArea()) || !this.isFailsafeNetworkStable()) return;
        this.harvesting = true;
        if (this.harvest?.row !== this.state) this.harvest = { row: this.state, pending: new Map(), confirmed: 0, idleTicks: 0 };
        if (this.harvest.confirmed >= 3 && ++this.harvest.idleTicks === HARVEST_TIMEOUT_TICKS) {
            const { row, confirmed, idleTicks } = this.harvest;
            this.emitFailsafe('Low BPS', 'No crop harvest confirmed for 8 seconds of continuous farming', { row, confirmed, idleTicks });
        }
    }

    isExpectedTeleport(details) {
        if (this.mode !== REWARPING) return false;
        if (rewarpHandler.phase === 'Waiting for barn' || rewarpHandler.phase === 'Landing at barn' || rewarpHandler.task?.state === 'Waiting for plot')
            return true;
        const point = rewarpHandler.rewarpStartPoint;
        return (
            rewarpHandler.rewarpAttempts > 0 &&
            this.isPoint(point) &&
            Math.hypot(details.toX - point.x, details.toY - point.y, details.toZ - point.z) <= rewarpSettings.triggerRadius
        );
    }

    getProtectedHotbarSlots() {
        return this.farmingSlot == null ? [] : [this.farmingSlot];
    }

    onFailsafeTrigger(event) {
        if (!this.enabled || event.infoOnly) return;
        const { type, reason, details, intensity } = event;
        if (event.scope === 'local') {
            if (type === 'Low BPS' || (type === 'GUI Open' && details.timedOut)) this.stopForFailsafe(reason, type);
            return;
        }
        if (event.scope !== 'global') return;
        if (type === 'Item Change' || (type === 'Repeated Death' && details.count >= 3) || (type === 'TP' && intensity >= 50)) {
            return this.stopForFailsafe(reason, type);
        }
        if (
            this.mode !== FARMING ||
            this.guiPaused ||
            Mousemat.active ||
            this.sprayonatorAction ||
            loadoutHandler.switching ||
            loadoutHandler.targetSlot !== null
        )
            return;
        if (type === 'Slot Change' && details.toSlot !== this.farmingSlot + 1 && Player.getHeldItemIndex() !== this.farmingSlot)
            return this.stopForFailsafe(reason, type);
        if (type === 'Velocity' && intensity >= 50) return this.stopForFailsafe(reason, type);
        if (type !== 'Rotation' || intensity <= 0) return;
        // Mousemat can finish restoring the tool before the server rotation is reported.
        const target = this.mousematTarget;
        if (target && Math.abs(getAngleDifference(target.yaw, details.toYaw)) <= 0.01 && Math.abs(target.pitch - details.toPitch) <= 0.01) return;
        this.stopForFailsafe(reason, type);
    }

    confirmHarvest(pos, state) {
        const harvest = this.harvest;
        if (!harvest) return;
        const key = `${pos.getX()},${pos.getY()},${pos.getZ()}`;
        const before = harvest.pending.get(key);
        if (!before || before.equals(state)) return;
        harvest.pending.delete(key);
        if (!state.isAir() && !(before.getBlock().equals(state.getBlock()) && /\bage=0\b/.test(String(state)))) return;
        harvest.confirmed++;
        harvest.idleTicks = 0;
    }

    onFarmStart(player) {}
    updateFarmState(player) {}
    invokeFarmState() {}

    trySprayonator() {
        const now = Date.now();
        if (this.sprayonatorUnavailable || !farmingSettings.useSprayonator || now < this.nextSprayCheckAt || now < this.nextTabCheckAt || !this.hasNoSpray()) {
            return false;
        }

        const slot = findItemInHotbar('Sprayonator');
        if (slot < 0) return false;

        this.sprayonatorOriginalSlot = this.farmingSlot;
        const action = {};
        this.sprayonatorAction = action;
        Client.unpressKeys();
        setItemSlot(slot, this);
        ScheduleTask(farmingDelays.ticks('sprayonatorAction'), () => {
            if (this.sprayonatorAction !== action) return;
            if (!Client.isInGui()) Client.rightClick();
            ScheduleTask(farmingDelays.ticks('sprayonatorAction'), () => {
                if (this.sprayonatorAction !== action) return;
                setItemSlot(this.sprayonatorOriginalSlot, this);
                this.startDelayTicks = Math.max(this.startDelayTicks, SPRAY_RESTORE_DELAY_TICKS);
                this.nextSprayCheckAt = Date.now() + SPRAY_CHECK_COOLDOWN_MS;
                this.sprayonatorAction = null;
            });
        });
        return true;
    }

    hasNoSpray() {
        return getTabListNames().some((line) => /\bSpray:\s*None\b/.test(stripTabFormatting(line?.getName?.() ?? line)));
    }

    beginRewarp(rewarpStartPoint = this.points.start, runPestKiller = false) {
        Client.unpressKeys();
        this.mode = REWARPING;
        rewarpHandler.start(this, rewarpStartPoint, runPestKiller);
    }

    isPestColumnClear(player) {
        const x = Math.floor(player.getX());
        const z = Math.floor(player.getZ());
        for (let y = Math.floor(player.getY()) + 2; y <= 76; y++) {
            if (String(World.getBlockAt(x, y, z)?.type?.getRegistryName?.()) !== 'minecraft:air') return false;
        }
        return true;
    }

    shouldRunBarnTasks() {
        return Date.now() >= this.nextTabCheckAt && (rewarpSettings.shouldRunVisitorMacro() || rewarpSettings.shouldRunPhilipBonus());
    }

    finishRewarp(player) {
        if (!loadoutHandler.select(loadoutHandler.farmingSlot)) return;
        if (Player.getHeldItemIndex() !== this.farmingSlot) {
            setItemSlot(this.farmingSlot, this);
            return;
        }
        this.mode = FARMING;
        this.startFarming(player);
    }

    handlePest(player) {
        if (this.mode === PEST && (this.pestTarget?.isDead() || (this.pestTarget && !this.isPestInRange(this.pestTarget)))) {
            this.finishPest();
            return true;
        }
        if (this.mode === FARMING) {
            this.pestTarget = getNearbyPest();
            if (!this.pestTarget) return false;
        }

        Client.unpressKeys();
        if (this.mode === FARMING) {
            this.pestRotation = { yaw: player.getYRot(), pitch: player.getXRot() };
            this.pestFarmState = {
                state: this.state,
                lastDirection: this.lastDirection,
                yaw: this.yaw,
                leftYaw: this.leftYaw,
                laneChanging: this.laneChanging,
            };
            this.mode = PEST;
            farmingSettings.originalSlot = Player.getHeldItemIndex();
        }
        const farmState = this.pestFarmState;
        if (!farmingSettings.selectVacuum(() => this.enabled && this.mode === PEST && this.pestFarmState === farmState)) return true;
        Client.setKey('rightclick', true);
        Rotations.trackEntity(this.pestTarget);
        return true;
    }

    isPestInRange(pest) {
        const eyes = Player.getPlayer()?.getEyePosition();
        if (!eyes) return false;
        const dx = pest.getX() - eyes.x();
        const dy = pest.getY() - eyes.y();
        const dz = pest.getZ() - eyes.z();
        return dx * dx + dy * dy + dz * dz <= MAX_PEST_TRACK_DISTANCE ** 2;
    }

    finishPest() {
        const rotation = this.pestRotation;
        const farmState = this.pestFarmState;
        if (!this.pestTarget && !rotation) return;

        this.mode = RESTORING_PEST;
        Rotations.stop();
        Client.unpressKeys();
        farmingSettings.restoreSlot();
        if (!rotation || !this.enabled) return;

        const resume = () => {
            const player = Player.getPlayer();
            if (this.enabled && this.pestFarmState === farmState && player) this.resumeFarming(player, farmState, rotation);
        };
        ScheduleTask(farmingDelays.ticks('pestRestore'), () => {
            if (!this.enabled || this.pestFarmState !== farmState) return;
            if (!farmingSettings.useMousemat) {
                this.pendingPestResume = resume;
                return;
            }
            if (Mousemat.restore()) {
                this.mousematTarget = Mousemat.rotation;
                Mousemat.onComplete(resume);
            } else {
                this.message(`&cNo Mousemat found in hotbar.`);
                this.toggle(false);
            }
        });
    }

    resumeFarming(player, farmState, rotation) {
        this.nextTabCheckAt = Date.now() + TAB_CHECK_GRACE_MS;
        if (!farmingSettings.useMousemat) {
            this.startFarming(player);
            Rotations.lookAtAngles(rotation.yaw, rotation.pitch);
        }
        Object.assign(this, farmState);
        this.pestTarget = null;
        this.pendingPestResume = null;
        this.pestRotation = null;
        this.pestFarmState = null;
        this.stallGraceTicks = PEST_STALL_GRACE_TICKS;
        this.mode = FARMING;
    }

    startFarming(player) {
        this.nextTabCheckAt = Date.now() + TAB_CHECK_GRACE_MS;
        this.stationaryTicks = 0;
        this.updatePosition(player);
        this.onFarmStart(player);
    }

    rotateTo(yaw, pitch, callback = null) {
        if (this.mode === FARMING && callback === null) {
            if (!this.farmingRotation) this.farmingRotation = { yaw, pitch };
            ({ yaw, pitch } = this.farmingRotation);
        }

        if (!farmingSettings.useMousemat) {
            const started = Rotations.lookAtAngles(yaw, pitch);
            if (started && callback) Rotations.onComplete(this.guardCallback(callback));
            return started;
        }

        Client.unpressKeys();
        Rotations.stop();
        if (!Mousemat.rotateTo(yaw, pitch)) {
            this.message(`&cNo Mousemat found in hotbar.`);
            this.toggle(false);
            return false;
        }
        this.mousematTarget = { yaw, pitch };
        if (callback) Mousemat.onComplete(this.guardCallback(callback));
        return true;
    }

    hold(key = '') {
        ['a', 'd', 'w', 's', 'shift'].forEach((movement) => Client.setKey(movement, key.includes(movement)));
        Client.setKey('leftclick', true);
        Client.setKey('sprint', false);
    }

    saveRewarpPoint(name) {
        const player = Player.getPlayer();
        if (!player) return;

        this.points[name] = { x: player.getX(), y: player.getY(), z: player.getZ() };
        writeConfigFile(this.pointsPath, this.points);
        this.message(`&aRewarp ${name} saved.`);
        if (this.rewarpPointsOverlap()) this.message('Rewarp point currently overlap. The macro will not work.');
    }

    rewarpPointsOverlap() {
        if (!this.isPoint(this.points.start) || !this.isPoint(this.points.end)) return false;
        const { start, end } = this.points;
        return Math.hypot(start.x - end.x, start.y - end.y, start.z - end.z) <= rewarpSettings.triggerRadius * 2;
    }

    isAtPoint(player, point) {
        if (!this.isPoint(point)) return false;
        const dx = player.getX() - point.x;
        const dy = player.getY() - point.y;
        const dz = player.getZ() - point.z;
        return dx * dx + dy * dy + dz * dz <= rewarpSettings.triggerRadius ** 2;
    }

    isPoint(point) {
        return Number.isFinite(point?.x) && Number.isFinite(point?.y) && Number.isFinite(point?.z);
    }

    getLaneSwitchDelayTicks() {
        return Math.round(randomInt(this.laneSwitchDelayMin, this.laneSwitchDelayMax) / 50);
    }

    addLaneSwitchDelaySettings() {
        this.laneSwitchDelayMin = 100;
        this.laneSwitchDelayMax = 300;
        this.addRangeSlider('Lane Switch Delay', 0, 600, { low: this.laneSwitchDelayMin, high: this.laneSwitchDelayMax }, (value) => {
            this.laneSwitchDelayMin = Math.round(value.low);
            this.laneSwitchDelayMax = Math.round(value.high);
        });
    }

    snapYaw(startingYaw, macroYaw) {
        return this.farmingRotation?.yaw ?? Math.round((startingYaw - macroYaw) / 90) * 90 + macroYaw;
    }

    updatePosition(player) {
        this.previousTickX = player.getX();
        this.previousTickZ = player.getZ();
    }

    consumeIgnoreTicks(player) {
        if (this.ignoreTicks <= 0) return false;
        this.ignoreTicks--;
        this.updatePosition(player);
        return true;
    }

    isStationaryForTicks(player, ticks) {
        const stationary = player.getX() === this.previousTickX && player.getZ() === this.previousTickZ;
        this.updatePosition(player);
        this.stationaryTicks = stationary ? this.stationaryTicks + 1 : 0;
        if (!stationary || this.stationaryTicks < ticks) return false;
        this.stationaryTicks = 0;
        return true;
    }
}

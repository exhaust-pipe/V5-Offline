import {
    ABIPHONE_MENU,
    clickMenuSlot,
    clickSlot,
    closeInventory,
    ensureHeldSlot,
    findPhoneSlot,
    holdUse,
    openInventory,
    sendCommand,
    swapInventoryStep,
    useAbiphone,
    useItem,
} from '../player/Actions';
import { OverlayManager } from '../../gui/OverlayUtils';
import { isDirectExit, resetMacroIntensity, updateMacroIntensity } from '../MacroIntensity';
import { ModuleBase } from '../ModuleBase';
import { finiteNumber } from '../NumberUtils';
import { ClientboundBlockUpdatePacket, ClientboundSectionBlocksUpdatePacket, ClientboundSetActionBarTextPacket } from '../Packets';
import Pathfinder from '../pathfinder/PathFinder';
import { GuiStability } from '../player/GuiStability';
import { findFirstItem, findItemInHotbar, getGuiName, toolId } from '../player/Inventory';
import { Rotations } from '../player/Rotations';
import { getLobbyId } from '../player/ServerInfo';
import { getArea, resetAreaCache } from '../TabListUtils';
import { Mouse } from '../Ungrab';
import { isLoadedEntity, sameEntityInstance } from '../Utils';
import { CombatBot } from '../../modules/combat/CombatBot';
import { GenericSlayerBoss } from './GenericSlayerBoss';
import { findMobExit } from './SlayerMovement';

const STATES = {
    IDLE: 'Idle',
    STARTING: 'Starting in 5 seconds',
    WARP: 'Warping',
    ISLAND: 'Checking island',
    RESTART: 'Waiting to leave restarting server',
    LOBBY: 'Waiting to switch lobbies',
    TRAVEL: 'Traveling',
    PREPARE_PHONE: 'Moving phone to hotbar',
    RESTORE_GEAR: 'Restoring hotbar equipment',
    CALL: 'Calling Maddox',
    PHONE: 'Selecting Maddox contact',
    SLAYER: 'Waiting for Slayer menu',
    MENU: 'Checking Slayer quest',
    CLAIM: 'Claiming Slayer reward',
    TIERS: 'Selecting Slayer tier',
    CANCEL: 'Confirming quest cancellation',
    CONFIRM: 'Confirming Slayer quest',
    ACCEPT: 'Waiting for quest start',
    MOBS: 'Slayer: killing mobs',
    BOSS: 'Slayer: fighting boss',
    COMPLETE: 'Boss slain',
};

const AUTO_SLAYER_MODES = {
    'minecraft:lime_terracotta': { afterSuccess: true, afterFailure: true },
    'minecraft:yellow_terracotta': { afterSuccess: true, afterFailure: false },
    'minecraft:red_terracotta': { afterSuccess: false, afterFailure: false },
};

let activeSlayer = null;
export const isSlayerRunning = () => activeSlayer !== null;
const TIERS = ['I', 'II', 'III', 'IV', 'V'];
export const MAX_ATTEMPTS = 4;
const MAX_NO_TARGET_ATTEMPTS = 3;
const MAX_CLICK_DELAY_MS = 1000;
const MAX_ACTION_DELAY_S = 5;
const RESPONSE_TIMEOUT_MS = 15000;
const DUPLICATE_COMPLETION_MS = 6000;
const NO_TARGET_TIMEOUT_MS = 10000;
const MOB_QUEST_TIMEOUT_MS = 30000;
const MOB_RECOVERY_DELAY_MS = 1500;
const MOB_PROGRESS_DISTANCE = 3;
const BOSS_NO_TARGET_TIMEOUT_MS = 20000;
const RESPAWN_SETTLE_MS = 1000;
const BOSS_TURN_JITTER_DEGREES = 30;
const clean = (value) => ChatLib.removeFormatting(String(value ?? '')).trim();
const cleanLabel = (value) =>
    clean(value)
        .replace(/^[^a-z0-9]+/i, '')
        .replace(/\s+/g, ' ');
const InventoryScreen = net.minecraft.client.gui.screens.inventory.InventoryScreen;
const SLAYER_MENU = /^(?:slayer|maddox(?: the slayer)?)$/i;
const isSlayerMenu = (title) => SLAYER_MENU.test(cleanLabel(title));
const MADDOX_CONTACT = /^maddox(?: the slayer)?(?:\s*\[[^\]]+\])?[^a-z0-9]*$/i;
const PLAYER_PROFILE = /^(\w{1,16})'s Profile$/;
const PROGRESS_SCALE = { k: 1000, m: 1e6, b: 1e9 };

function progressValue(text) {
    const value = Number.parseFloat(text.replace(/,/g, ''));
    return value * (PROGRESS_SCALE[text.slice(-1).toLowerCase()] || 1);
}

function isOtherPlayerProfile(title) {
    const match = PLAYER_PROFILE.exec(title);
    return !!match && match[1].toLowerCase() !== Player.getName().toLowerCase();
}

export class SlayerMacro extends ModuleBase {
    constructor(config) {
        super({
            name: `Auto ${config.type} Slayer`,
            subcategory: 'Combat',
            description: config.description,
            tooltip: config.tooltip || 'Start with the module keybind. Select a weapon slot and a way to call Maddox.',
            autoDisableOnWorldUnload: false,
            isMacro: true,
            protectedHotbarSlots: (module) => module.weapons?.map((weapon) => weapon.slot) ?? [],
        });
        this.bindToggleKey();
        this.config = config;
        const minimumTier = config.minTier ?? 1;
        this.tier = config.defaultTier ?? minimumTier;
        this.phone = 'Maddox Batphone';
        this.clickDelay = { low: 200, high: 400 };
        this.actionDelay = { low: 1, high: 3 };
        this.phoneSwap = null;
        this.pendingBoss = null;
        this.bossModule = null;
        this.menuClickDelay = false;
        this.lastMobTarget = null;
        this.lastKilledMobPosition = null;
        this.recoveringSlayer = false;
        this.questPhase = null;
        this.state = STATES.IDLE;
        this.revision = 0;
        this.guiStability = new GuiStability();
        this.noTargetAttempts = 0;
        this.restartQuestPending = false;
        this.forceWarp = false;

        if (minimumTier < config.maxTier) {
            this.addSlider(
                'Slayer Tier',
                minimumTier,
                config.maxTier,
                this.tier,
                (value) => (this.tier = Math.max(minimumTier, Math.min(config.maxTier, Math.round(finiteNumber(value, minimumTier))))),
                'Slayer quest tier. Applies on the next start.'
            );
        }
        this.addMultiToggle(
            'Slayer Phone',
            ['Maddox Batphone', 'Abiphone', '/call'],
            true,
            (selected) => (this.phone = selected.find((option) => option.enabled)?.name || 'Maddox Batphone'),
            'Moves the selected phone to the hotbar if needed. Abiphone requires the Maddox contact. /call sends /call maddox without using an item. Applies on the next start.',
            'Maddox Batphone'
        );
        const slider = (title, field, min, max, initial, description) => {
            this[field] = initial;
            const update = (value) => (this[field] = Math.max(min, Math.min(max, Math.round(finiteNumber(value, initial)))));
            this.addSlider(title, min, max, initial, update, description);
        };
        slider('Slayer Weapon Slot', 'weaponSlot', 1, 8, 1, 'Melee weapon for boss fights and the default for mobs. Applies on the next start.');
        slider('Mob Weapon Slot', 'mobWeaponSlot', 0, 8, 0, 'Weapon for farming mobs. Set to 0 to use Slayer Weapon Slot. Applies on the next start.');
        this.addRangeSlider(
            'Slayer Click Delay (ms)',
            100,
            MAX_CLICK_DELAY_MS,
            this.clickDelay,
            (value) => (this.clickDelay = value),
            'Applies to menus, inventory, calls, boss items, spacing and laser dodges. Once on target, recheck boss aim after this delay. Melee uses Combat Bot CPS.'
        );
        const actionDelay = this.addRangeSlider(
            'Slayer Action Delay (s)',
            0,
            MAX_ACTION_DELAY_S,
            this.actionDelay,
            (value) => (this.actionDelay = value),
            'Delay for commands, lobby switches, travel, slot changes and quest changes. When a boss spawns, randomly turn toward the last kill or keep fighting mobs for this delay.'
        );
        actionDelay.step = 0.1;
        actionDelay.precision = 1;
        this.mobRotation = this.addRotationSettings('Mob', false);
        this.config.bossRotation = this.addRotationSettings('Boss', true);
        this.addBossMovementSettings();
        this.option(
            'deploy',
            'Auto Deployable',
            'Place a Power Orb or Flare when Mana and Vitality allow. With Auto Healing, save one sword heal below 85% HP.'
        );
        this.option(
            'healing',
            'Auto Healing',
            'Use a healing wand or Zombie Sword when enough Vitality is visible. Wait half a random Click Delay after switching and again after use.'
        );

        slider(
            'Lobby Failsafe Threshold',
            'lobbyThreshold',
            1,
            1000,
            100,
            'Chat Mention, Player Grief and deaths. Wait for the boss fight to end before switching.'
        );
        slider(
            'Exit Failsafe Threshold',
            'exitThreshold',
            1,
            1000,
            150,
            'Other scored events. Item and slot changes bypass the threshold. Wait for the boss fight to end before stopping.'
        );
        slider('Intensity Decay per 10s', 'intensityDecay', 0, 50, 5, 'Subtract this amount from both counters every 10 seconds. Set to 0 to disable decay.');

        // Register the counters before ModuleBase starts the timer. The selected area determines the rows on enable.
        this.createOverlay([], { sessionTrackedValues: { questsCompleted: 0, questsFailed: 0 } });

        // Publish target changes before Combat Bot can click on the previous tick's target.
        this.on('tick', () => this.tick())
            .setPriority(Priority.HIGH)
            .unregister();
        this.on('entityDamage', (entity) => {
            if (this.state !== STATES.MOBS || this.pendingBoss || !sameEntityInstance(entity, CombatBot.target)) return;
            this.lastMobTarget = entity;
            this.mobProgress = null;
        });
        this.on('entityDeath', (entity) => this.rememberMobKill(entity));
        const readVitals = (text) => this.bossModule?.gear.readVitals(clean(text));
        this.on('actionBar', readVitals).setCriteria('${text}');
        this.on('packetReceived', (packet) => {
            if (packet instanceof ClientboundSetActionBarTextPacket) readVitals(packet.text().getString());
        }).setFilteredClass(ClientboundSetActionBarTextPacket);
        this.on('chat', (event) => this.onChat(clean(event.message.getUnformattedText())));
        this.on('worldUnload', () => this.onWorldChange());
        this.on('worldLoad', () => this.onWorldChange());
    }

    handleBossBlocks(packet) {
        const tracker = this.bossModule?.tracker;
        if (!tracker) return;
        const updates = [];
        const schedule = (callback) => updates.push(callback);
        if (packet instanceof ClientboundBlockUpdatePacket) tracker.blockUpdate(packet.getPos(), packet.getBlockState(), schedule);
        else if (packet instanceof ClientboundSectionBlocksUpdatePacket) packet.runUpdates((pos, state) => tracker.blockUpdate(pos, state, schedule));
        if (!updates.length) return;
        Client.scheduleTask(
            this.guardCallback(() => {
                // A new fight can start inside the same macro session.
                if (this.bossModule?.tracker !== tracker) return;
                for (const apply of updates) apply();
            })
        );
    }

    trackBossBlocks() {
        this.on('packetReceived', (packet) => this.handleBossBlocks(packet)).setFilteredClass(ClientboundBlockUpdatePacket);
        this.on('packetReceived', (packet) => this.handleBossBlocks(packet)).setFilteredClass(ClientboundSectionBlocksUpdatePacket);
    }

    option(key, title, description, initial = true) {
        this.config[key] = initial;
        this.addToggle(title, (value) => (this.config[key] = !!value), description, initial);
    }

    addAreaPlayerLimit(initial, description) {
        this.maxAreaPlayers = initial;
        return this.addSlider(
            'Slayer Area Player Limit',
            0,
            5,
            initial,
            (value) => (this.maxAreaPlayers = Math.max(0, Math.min(5, Math.round(finiteNumber(value, initial))))),
            description
        );
    }

    addRotationSettings(phase, defaultEnabled) {
        const rotation = {};
        const update = () => {
            slider.visible = toggle.enabled;
            rotation.rotationSpeed = toggle.enabled ? slider.value * 10 : null;
            if (CombatBot.externalTargetOptions.rotation === rotation && Rotations.isTrackingEntity(CombatBot.target)) CombatBot.refreshTargetRotation();
        };
        const toggle = this.addToggle(
            `Override ${phase} Rotation Speed`,
            update,
            `Use a custom rotation speed during the ${phase.toLowerCase()} phase. Takes priority over Combat Bot and global speed settings.`,
            defaultEnabled
        );
        const slider = this.addSlider(`${phase} Rotation Speed`, 30, 60, 35, update, 'Uses the same scale as the global Rotation Speed setting.');
        update();
        return rotation;
    }

    addBossMovementSettings() {
        const update = () => {
            this.config.extraMovement = !!toggle.enabled;
            range.visible = this.config.extraMovement;
        };
        const toggle = this.addToggle(
            'Extra Boss Movement',
            update,
            'After Slayer Click Delay, move against boss movement and sidestep obstacles. If you back out of reach, keep swinging in place for up to 1 second before chasing. Applies on the next start.',
            true
        );
        this.config.movementRange = { low: 1, high: 3 };
        const range = this.addRangeSlider(
            'Boss Movement Range (blocks)',
            0,
            3,
            this.config.movementRange,
            (value) => (this.config.movementRange = value),
            'Start moving below the lower distance and stop above the upper distance. Applies on the next start.'
        );
        range.step = 0.1;
        range.precision = 1;
        update();
    }

    overlayStatus() {
        return {
            State: () => (this.state === STATES.BOSS && this.bossModule.status) || this.state,
            Quest: () => this.questName || 'None',
            Target: () => (CombatBot.enabled ? CombatBot.getTargetDisplayName(CombatBot.target) : 'None'),
            ...this.overlayFields(),
            'Quests Completed': () => OverlayManager.getTrackedValue(this.oid, 'questsCompleted'),
            'Quests Failed': () => OverlayManager.getTrackedValue(this.oid, 'questsFailed'),
            'No-Target Attempts': () => `${this.noTargetAttempts}/${MAX_NO_TARGET_ATTEMPTS}`,
            'Lobby intensity': () => `${this.lobbyIntensity ?? 0}/${this.lobbyThreshold}${this.pendingFailsafe === 'lobby' ? ' (pending)' : ''}`,
            'Exit intensity': () => `${this.exitIntensity ?? 0}/${this.exitThreshold}${this.pendingFailsafe === 'exit' ? ' (pending)' : ''}`,
        };
    }

    overlayFields() {
        return {};
    }

    onEnable() {
        if (activeSlayer) return this.fail(`Stop ${activeSlayer.name} first.`);
        if (CombatBot.enabled && CombatBot.isParentManaged) return this.fail('Combat Bot is already managed by another macro.');
        if (!Player.getPlayer() || !World.getWorld()) return this.fail('Join SkyBlock before starting Slayer.');
        this.createOverlay([{ title: 'Status', data: this.overlayStatus() }]);
        const BossModule = this.config.bossModules?.[this.tier] || this.config.bossModule || GenericSlayerBoss;
        const tierName = TIERS[this.tier - 1];
        this.questName = `${this.config.boss} ${tierName}`;
        this.callMethod = this.phone;
        this.combatSlot = this.weaponSlot - 1;
        this.mobSlot = this.mobWeaponSlot === 0 ? this.combatSlot : this.mobWeaponSlot - 1;
        this.weapons = [{ slot: this.combatSlot, name: 'Slayer Weapon Slot' }];
        if (this.mobSlot !== this.combatSlot) this.weapons.push({ slot: this.mobSlot, name: 'Mob Weapon Slot' });
        this.bossModule = new BossModule({
            ...this.config,
            owner: this,
            tierName,
            combatSlot: this.combatSlot,
            clickDelay: () => this.randomDelay(true),
            actionDelay: () => this.randomDelay(),
        });
        this.originalSlot = Player.getHeldItemIndex();
        activeSlayer = this;
        resetMacroIntensity(this);
        this.pendingFailsafe = null;
        this.pendingDirectExit = null;
        this.pendingLobbySwitch = null;
        this.lobbyHop = null;
        this.lobbyHops = 0;
        this.phoneSwap = null;
        this.displacedItem = null;
        this.menuAttempts = 0;
        this.warpAttempts = 0;
        this.noTargetAttempts = 0;
        this.mobQuest = null;
        this.restartQuestPending = false;
        this.forceWarp = false;
        this.lastCompletedAt = 0;
        this.autoSlayer = null;
        this.resumeAfterFailure = false;
        this.resetIsland();
        this.questVerified = false;
        this.questResultPending = false;
        this.questPhase = null;
        this.staleScoreboardPhase = null;
        this.recoveringSlayer = false;
        Mouse.ungrab();
        if (CombatBot.enabled) CombatBot.toggle(false);
        this.stopCombat();
        this.transition(STATES.STARTING, 5000);
        this.message(`&a${this.questName}. Starting in 5 seconds. Toggle off to cancel.`);
    }

    onDisable() {
        this.revision++;
        this.state = STATES.IDLE;
        this.questVerified = false;
        this.questResultPending = false;
        this.questPhase = null;
        this.recoveringSlayer = false;
        if (activeSlayer !== this) return;
        try {
            this.stopCombat();
            this.cancelPhoneSwap();
            this.guiStability.reset();
            if (Player.getPlayer() && this.isSlayerGui(getGuiName())) closeInventory();
            if (Player.getPlayer()) ensureHeldSlot(this.originalSlot);
        } finally {
            activeSlayer = null;
            Mouse.regrab();
        }
        this.message('&cDisabled');
    }

    fail(reason) {
        this.message(`&c${reason} Stopping macro.`);
        this.toggle(false);
    }

    locationDetails(goals = [this.config.destination]) {
        const position = [Player.getX(), Player.getY(), Player.getZ()].map((value) => value.toFixed(1)).join(', ');
        const destinations = goals.map((point) => `(${point.join(', ')})`).join(' / ');
        return `Player XYZ: (${position}); destination XYZ: ${destinations}.`;
    }

    recoverSlayer(reason, questFailed = false) {
        if (this.recoveringSlayer && !this.pathPending && this.state !== STATES.LOBBY) return;
        this.recoveringSlayer = true;
        this.staleScoreboardPhase = questFailed && this.questVerified && this.inBossPhase() ? this.scoreboardPhase() : null;
        if (questFailed && this.questVerified && this.autoSlayer.afterFailure) this.resumeAfterFailure = true;
        this.questVerified = false;
        this.questPhase = null;
        this.menuAttempts = 0;
        this.warpAttempts = 0;
        this.cancelPhoneSwap();
        if (this.pendingFailsafe === 'exit') return this.executePendingExit();
        this.message(`&e${reason} Returning to ${this.config.area} to resume Slayer.`);
        this.pathTo([this.config.destination], STATES.CALL, this.config.area, RESPAWN_SETTLE_MS);
    }

    onPlayerDeath() {
        this.recoverSlayer('The player died.', true);
    }

    randomDelay(click = false) {
        const delay = click ? this.clickDelay : this.actionDelay;
        const minimum = click ? 100 : 0;
        const maximum = click ? MAX_CLICK_DELAY_MS : MAX_ACTION_DELAY_S;
        const first = Math.max(minimum, Math.min(maximum, finiteNumber(delay?.low, click ? 200 : 1)));
        const second = Math.max(minimum, Math.min(maximum, finiteNumber(delay?.high, click ? 400 : 3)));
        return (Math.min(first, second) + Math.random() * Math.abs(first - second)) * (click ? 1 : 1000);
    }

    setReadyAt(readyAt) {
        this.readyAt = readyAt;
        this.deadline = readyAt + RESPONSE_TIMEOUT_MS;
    }

    defer(minimum = 0, click = false) {
        this.setReadyAt(Date.now() + minimum + this.randomDelay(click || this.menuClickDelay));
    }

    transition(state, minimum = 0, click = false) {
        this.defer(minimum, click);
        this.enterState(state);
    }

    enterState(state) {
        this.revision++;
        this.state = state;
        this.phoneReadySlot = -1;
        this.noTargetSince = null;
        this.guiStability.reset();
    }

    stopCombat() {
        this.pendingBoss = null;
        this.menuClickDelay = false;
        this.mobProgress = null;
        this.warpIfTrapped = false;
        this.lastMobTarget = null;
        this.lastKilledMobPosition = null;
        if (activeSlayer !== this) return;
        this.bossModule?.stop();
        if (CombatBot.failsafeRun?.parent?.module === this) CombatBot.toggle(false, true);
        Pathfinder.resetPath();
        Client.stopMovement();
        Client.setKey('sprint', false);
        Client.setKey('leftclick', false);
        holdUse(false);
        Rotations.stop();
    }

    checkWeaponChange() {
        const inventory = Player.getInventory();
        for (const { slot, id } of this.weapons) {
            if (id && toolId(inventory && inventory.getStackInSlot(slot)) !== id) {
                return this.checkFailsafeTool(false, `Slayer weapon changed in slot ${slot + 1}.`, slot);
            }
        }
        return this.checkFailsafeTool(true);
    }

    onFailsafeTrigger(event) {
        if (!this.enabled) return;
        if (isDirectExit(event)) {
            this.pendingDirectExit ??= { type: event.type, reason: event.reason };
            this.pendingFailsafe = 'exit';
            return this.handlePendingAction();
        }
        if (event.infoOnly) return;
        if (event.scope === 'global') return this.updateIntensity(event);
        if (event.type === 'GUI Open' && event.details.timedOut) this.stopForFailsafe(event.reason, event.type);
    }

    executePendingExit() {
        if (this.pendingDirectExit) return this.stopForFailsafe(this.pendingDirectExit.reason, this.pendingDirectExit.type);
        this.stopForFailsafe(`Exit intensity reached the threshold of ${this.exitThreshold}.`, 'Exit Threshold');
    }

    updateIntensity(event) {
        updateMacroIntensity(this, event, 'lobby');
        // Decay during a boss fight must not cancel an action that already reached its threshold.
        if (this.exitIntensity >= this.exitThreshold) this.pendingFailsafe = 'exit';
        else if (!this.pendingFailsafe && this.lobbyIntensity >= this.lobbyThreshold) this.pendingFailsafe = 'lobby';
    }

    inBossPhase() {
        if (this.state === STATES.STARTING) return false;
        if (this.state === STATES.BOSS || this.pendingBoss || (this.phoneSwap && this.phoneSwap.phase === STATES.BOSS)) return true;
        return (this.activeScoreboardPhase(true) || this.questPhase) === STATES.BOSS;
    }

    canSwitchLobby() {
        if (this.recoveringSlayer) return false;
        const travelingToFarm = this.state === STATES.TRAVEL && this.afterTravel === STATES.CALL;
        if (!travelingToFarm && ![STATES.MOBS, STATES.CALL, STATES.RESTART].includes(this.state)) return false;
        return !this.restartQuestPending && !Client.isInGui() && (this.onIsland() || (this.pendingLobbySwitch && getArea() === 'unknown'));
    }

    onServerRestartNotice() {
        const fighting = this.state === STATES.BOSS || !!this.pendingBoss;
        const restoringBoss = this.phoneSwap && this.phoneSwap.phase === STATES.BOSS;
        if (!fighting && this.questPhase !== STATES.BOSS && !restoringBoss) return;

        // The server refunds the spawn XP, so the ongoing quest resumes with mobs.
        this.questPhase = STATES.MOBS;
        this.noTargetAttempts = 0;
        if (restoringBoss) this.phoneSwap.phase = STATES.MOBS;
        if (!fighting) return;
        this.stopCombat();
        this.enterState(STATES.RESTART);
    }

    onServerRestart() {
        if (this.pendingFailsafe || this.pendingLobbySwitch || this.lobbyHop || !this.canSwitchLobby() || this.inBossPhase()) return false;
        this.lobbyHops = 0;
        this.queueLobbySwitch('Server restarting.');
        // A transfer can still be interrupted on the way to the Hub Selector.
        if (this.config.island === 'Hub') return false;
    }

    handlePendingAction() {
        if (!this.pendingFailsafe && !this.pendingLobbySwitch) return false;
        if (this.inBossPhase()) {
            if (this.state === STATES.LOBBY) {
                this.lobbyHop = null;
                this.setReadyAt(Date.now());
                this.enterState(this.questVerified && this.questPhase === STATES.MOBS ? STATES.MOBS : STATES.ISLAND);
            }
            return false;
        }
        if (this.pendingFailsafe === 'exit') {
            this.executePendingExit();
            return true;
        }
        if (!this.canSwitchLobby()) return false;
        if (!this.pendingLobbySwitch) {
            this.lobbyHops = 0;
            this.reportFailsafeAction('Lobby Threshold', `Lobby intensity reached the threshold of ${this.lobbyThreshold}.`, 'Switching lobby', 'warning');
        }
        this.queueLobbySwitch(this.pendingLobbySwitch || 'Lobby failsafe threshold reached.');
        return true;
    }

    tick() {
        if (!this.enabled) return;
        this.updateIntensity();
        const player = Player.getPlayer();
        if (!player || !World.getWorld()) return this.stopCombat();
        if (player.isDeadOrDying()) {
            this.onPlayerDeath();
            if (!this.enabled) return;
            this.setReadyAt(Math.max(this.readyAt, Date.now() + RESPAWN_SETTLE_MS));
            return;
        }
        if (this.handlePendingAction()) return;
        const guiReady = this.guiStability.update();
        const inCombat = this.state === STATES.MOBS || this.state === STATES.BOSS;
        this.checkUnexpectedGui(inCombat && Client.isInGui() && !Client.isInChat() && !this.isSlayerGui(this.guiStability.guiName));
        if (!this.enabled) return;
        if (guiReady && this.guiStability.windowId > 0 && isOtherPlayerProfile(this.guiStability.guiName)) {
            if (!player.containerMenu.getCarried().isEmpty()) return;
            if (this.state === STATES.PHONE || this.state === STATES.SLAYER) return this.retryMenu('A player profile interrupted the call');
            closeInventory();
            this.guiStability.reset();
            return;
        }
        if (Date.now() < this.readyAt) return;

        if (this.recoveringSlayer && this.state === STATES.TRAVEL && this.afterTravel === STATES.CALL) {
            if (!player.onGround()) return;
            if (!this.onIsland()) {
                this.transition(STATES.WARP);
                return;
            }
            if (Client.isInGui()) {
                closeInventory();
                this.defer(0, true);
                return;
            }
            this.recoveringSlayer = false;
            if (this.handlePendingAction()) return;
        }

        if (this.state === STATES.MOBS || this.state === STATES.BOSS) return this.tickCombat(guiReady);

        switch (this.state) {
            case STATES.STARTING: {
                const inventory = Player.getInventory();
                const gear = this.bossModule.gear;
                for (const weapon of this.weapons) {
                    const item = inventory && inventory.getStackInSlot(weapon.slot);
                    if (!item) {
                        const reason = `Select an occupied ${weapon.name}.`;
                        if (this.isFailsafeEnabled('Item Change')) return this.emitFailsafe('Item Change', reason, { slot: weapon.slot + 1 });
                        return this.fail(reason);
                    }
                    weapon.id = toolId(item);
                    if (weapon.slot === this.combatSlot && gear.hotbarIssue) {
                        const issue = gear.hotbarIssue(item);
                        if (issue) return this.fail(issue);
                    }
                    if (this.callMethod !== '/call' && this.isPhone(item)) return this.fail(`The phone is occupying the ${weapon.name}.`);
                }
                if (this.callMethod !== '/call') {
                    const phoneSlot = findFirstItem(inventory, this.callMethod);
                    if (phoneSlot < 0 || phoneSlot >= 36) return this.fail(`${this.callMethod} is missing from the inventory.`);
                }
                this.transition(STATES.WARP);
                break;
            }
            case STATES.WARP: {
                if (Client.isInGui()) {
                    closeInventory();
                    this.defer(150, true);
                    break;
                }
                if (!this.forceWarp && this.onIsland()) {
                    this.transition(STATES.ISLAND);
                    break;
                }
                if (++this.warpAttempts > MAX_ATTEMPTS) return this.fail(`Could not travel to ${this.config.island}. Check your warp access.`);
                const command = this.warpCommand(this.forceWarp);
                this.forceWarp = false;
                this.warpTo(command);
                break;
            }
            case STATES.ISLAND:
                if (this.recoveringSlayer && !player.onGround()) return;
                this.checkIsland();
                break;
            case STATES.RESTART:
            case STATES.LOBBY:
                if (Client.isInGui()) {
                    if (guiReady && this.isSlayerGui(this.guiStability.guiName) && player.containerMenu.getCarried().isEmpty()) {
                        closeInventory();
                        this.defer(0, true);
                    }
                    return;
                }
                if (this.state === STATES.RESTART) {
                    if (!this.serverRestartPending) this.transition(STATES.ISLAND);
                    break;
                }
                this.switchLobby(Date.now() - this.lobbyWaitStartedAt);
                this.pendingLobbySwitch = null;
                break;
            case STATES.TRAVEL:
                this.travel();
                break;
            case STATES.CALL:
                if (!this.restartQuestPending && this.checkPopulation('area')) break;
                if (this.resumeAfterFailure) {
                    this.resumeAfterFailure = false;
                    return this.startCombat(STATES.MOBS, true);
                }
                if (guiReady) this.callMaddox();
                else if (Date.now() >= this.deadline) this.retryMenu();
                break;
            case STATES.PREPARE_PHONE:
            case STATES.RESTORE_GEAR:
                if (Date.now() >= this.deadline) this.fail('Moving the phone timed out.');
                else if (guiReady) this.preparePhone();
                break;
            default:
                this.tickMenu(guiReady);
                break;
        }
    }

    tickMenu(guiReady) {
        if (guiReady) this.handleMenu();
        else if (Date.now() >= this.deadline) this.retryMenu();
    }

    onIsland() {
        return getArea() === this.config.island;
    }

    warpCommand() {
        return this.config.warp;
    }

    warpTo(command) {
        sendCommand(command);
        this.transition(STATES.ISLAND, 3000);
    }

    resetIsland() {}

    checkPopulation() {
        return false;
    }

    getAreaPlayers() {
        return World.getAllPlayers().filter(
            (player) => player.getUUID().version() === 4 && this.config.boundaryCheck(player.getX(), player.getY(), player.getZ())
        );
    }

    checkAreaPopulation(count = this.getAreaPlayers().length) {
        this.areaPlayers = count;
        if (this.maxAreaPlayers <= 0 || count <= this.maxAreaPlayers) return false;
        this.queueLobbySwitch(`${this.config.area} has ${count} players (limit ${this.maxAreaPlayers}).`);
        return true;
    }

    atFarmArea() {
        return this.config.boundaryCheck(Player.getX(), Player.getY(), Player.getZ());
    }

    queueLobbySwitch(reason) {
        this.stopCombat();
        this.pathPending = false;
        this.pendingLobbySwitch = reason;
        const delay = Math.ceil(this.randomDelay());
        this.message(`&e${reason} Waiting ${delay} ms (Action Delay) before switching lobbies.`);
        this.lobbyWaitStartedAt = Date.now();
        this.setReadyAt(this.lobbyWaitStartedAt + delay);
        this.enterState(STATES.LOBBY);
    }

    switchLobby(waitedMs) {
        if (++this.lobbyHops > MAX_ATTEMPTS) return this.fail(`Could not find another ${this.config.island} lobby.`);
        this.questVerified = false;
        this.warpAttempts = 0;
        this.lobbyHop = { previous: getLobbyId(), returning: false };
        this.message(`&eSwitching ${this.config.island} lobbies after ${waitedMs} ms (${this.lobbyHops}/${MAX_ATTEMPTS}).`);
        this.warpTo('warp hub');
    }

    checkIsland() {
        if (this.lobbyHop) {
            if (!this.lobbyHop.returning) {
                if (getArea() === 'Hub') {
                    this.lobbyHop.returning = true;
                    this.warpTo(this.warpCommand());
                } else if (Date.now() >= this.deadline) this.queueLobbySwitch('Hub transfer timed out.');
                return;
            }
            if (this.onIsland()) {
                const current = getLobbyId();
                if (this.lobbyHop.previous && !current && Date.now() < this.readyAt + 2000) return;
                if (current && current === this.lobbyHop.previous) return this.queueLobbySwitch('Returned to the same lobby.');
                this.lobbyHop = null;
            }
        }
        if (!this.onIsland()) {
            if (Date.now() >= this.deadline) this.transition(STATES.WARP);
            return;
        }
        this.warpAttempts = 0;
        if (this.restartQuestPending) return this.beginMenu(true);
        if (this.checkPopulation('island')) return;
        if (!this.recoveringSlayer && this.atFarmArea()) {
            this.message(`&aAlready in ${this.config.area}. Calling Maddox.`);
            this.beginMenu();
        } else {
            this.message(`&aTraveling to ${this.config.area}.`);
            this.menuAttempts = 0;
            this.pathTo([this.config.destination], STATES.CALL, this.config.area, 0, this.noTargetAttempts === 2);
        }
    }

    pathTo(goals, nextState, destination, minimum = 0, fromPlayer = false) {
        this.stopCombat();
        this.pathGoals = goals;
        this.afterTravel = nextState;
        this.destination = destination;
        this.pathPending = false;
        this.pathAttempts = 0;
        this.pathFromPlayer = fromPlayer;
        if (this.state === STATES.LOBBY && !minimum) this.enterState(STATES.TRAVEL);
        else this.transition(STATES.TRAVEL, minimum);
    }

    travelPlan() {
        return { goals: this.pathGoals };
    }

    travel() {
        if (this.pathPending) {
            if (Date.now() >= this.deadline) this.travelFailed(`Travel to ${this.destination} timed out. ${this.locationDetails(this.pathGoals)}`);
            return;
        }
        const { goals, intermediate } = this.travelPlan();
        this.pathPending = true;
        this.pathAttempts++;
        this.deadline = Date.now() + 120000;
        const revision = this.revision;
        Pathfinder.findPath(
            goals,
            (success) => {
                if (!this.enabled || this.state !== STATES.TRAVEL || this.revision !== revision) return;
                this.pathPending = false;
                if (success && intermediate) {
                    this.pathAttempts = 0;
                    this.defer(0, true);
                } else if (success) this.transition(this.afterTravel, 0, this.afterTravel !== STATES.CALL);
                else {
                    const reason = `No path to ${this.destination} (${this.pathAttempts}/${MAX_ATTEMPTS}). ${this.locationDetails(this.pathGoals)}`;
                    if (this.pathAttempts >= MAX_ATTEMPTS) this.travelFailed(reason);
                    else {
                        this.message(`&e${reason} Retrying.`);
                        this.defer(1000);
                    }
                }
            },
            {
                walkArrivalRadius: this.afterTravel === STATES.CALL ? 5 : 2,
                walkArrivalHeightTolerance: this.afterTravel === STATES.CALL ? 5 : null,
                avoidPoints: this.config.avoidPoints,
                avoidRadius: 3,
                allowWarpStarts: !this.pathFromPlayer && !intermediate,
                deferJumpOnTurn: this.warpIfTrapped,
                silent: !!intermediate,
            }
        );
    }

    travelFailed(reason) {
        if (this.warpIfTrapped) this.retryNoTarget(0, reason);
        else this.fail(reason);
    }

    isSlayerGui(name) {
        name = cleanLabel(name);
        return SLAYER_MENU.test(name) || name === this.config.boss || name === 'Confirm' || ABIPHONE_MENU.test(name);
    }

    findMenuItem(name) {
        const items = Player.getContainer()?.getItems() || [];
        const target = typeof name === 'string' ? cleanLabel(name).toLowerCase() : null;
        for (let slot = 0; slot < items.length - 36; slot++) {
            const item = items[slot];
            if (!item) continue;
            const label = cleanLabel(item.getName());
            if (target === null ? name.test(label) : label.toLowerCase() === target) return { slot, item };
        }
        return null;
    }

    lore(entry) {
        return (entry.item.getLore() || []).map(clean).join('\n');
    }

    click(entry, nextState, button = 'LEFT') {
        let menu = null;
        if (nextState === STATES.PHONE) menu = ABIPHONE_MENU;
        else if (nextState === STATES.SLAYER || nextState === STATES.CLAIM) menu = isSlayerMenu;
        else if (nextState === STATES.TIERS) menu = (title) => cleanLabel(title) === this.config.boss;
        else if (nextState === STATES.CANCEL || nextState === STATES.CONFIRM) menu = (title) => cleanLabel(title) === 'Confirm';
        if (clickMenuSlot(entry.slot, this, menu, false, button)) this.transition(nextState, 0, true);
    }

    beginMenu(click = false) {
        this.stopCombat();
        this.menuClickDelay = click;
        this.menuAttempts = 0;
        this.transition(STATES.CALL);
    }

    retryMenu(reason = `${this.state} timed out`) {
        if (Client.isInGui()) closeInventory();
        if (++this.menuAttempts >= MAX_ATTEMPTS) return this.fail(`${reason} after ${MAX_ATTEMPTS} attempts.`);
        this.message(`&e${reason}. Calling Maddox again.`);
        this.transition(STATES.CALL, 1000);
    }

    isPhone(item) {
        return !!item && clean(item.getName()).toLowerCase().includes(this.callMethod.toLowerCase());
    }

    preparePhone() {
        const mc = Client.getMinecraft();
        const inventory = Player.getInventory();
        if (!inventory) return;
        if (!this.phoneSwap) {
            if (findItemInHotbar(this.callMethod) !== -1) {
                this.transition(STATES.CALL);
                return;
            }
            const source = findFirstItem(inventory, this.callMethod);
            if (source < 9 || source >= 36) return this.fail(`${this.callMethod} is missing from the inventory.`);
            const target = findPhoneSlot(inventory, [
                ...this.getProtectedHotbarSlots(),
                8,
                findItemInHotbar('Aspect of the End'),
                findItemInHotbar('Aspect of the Void'),
            ]);
            if (target === -1) return this.fail('No hotbar slot is available for the phone.');
            this.phoneSwap = { source, target: 36 + target, step: 0, openAttempts: 0 };
        }

        const swap = this.phoneSwap;
        if (!(Client.currentGui.get() instanceof InventoryScreen)) {
            if (swap.step !== 0) return this.fail('The inventory closed while moving the phone.');
            if (Client.isInGui()) closeInventory();
            else {
                if (++swap.openAttempts > MAX_ATTEMPTS) return this.fail('Could not open the inventory to move the phone.');
                openInventory(this);
            }
            this.guiStability.reset();
            this.defer(0, true);
            return;
        }

        const container = Player.getContainer();
        if (!container) return;
        const carried = mc.player.containerMenu.getCarried();
        const backpack = swap.phase ? swap.target : swap.source;
        const hotbar = swap.phase ? swap.source : swap.target;
        if (swap.step === 0) {
            if (!carried.isEmpty()) return this.fail('Clear the inventory cursor before moving the phone.');
            if (!this.isPhone(container.getStackInSlot(swap.source))) return this.fail('The phone moved out of its inventory slot.');
            const displaced = container.getStackInSlot(swap.target);
            const itemName = displaced && clean(displaced.getName());
            if (swap.phase && itemName !== swap.itemName) return this.fail('The item swapped with the phone moved. Check your hotbar.');
            swap.itemName = itemName;
        } else if (swap.step === 1) {
            if (!this.isPhone(Item.fromMC(carried))) return;
        } else {
            if (!this.isPhone(container.getStackInSlot(swap.target))) return;
            if (swap.step === 3 && !carried.isEmpty()) return;
        }
        if (swap.step < 2 || !carried.isEmpty()) {
            if (!swapInventoryStep(backpack, hotbar, swap.step, !!swap.phase, this.callMethod)) {
                return this.fail('Could not move the phone safely. Check your inventory before continuing.');
            }
            swap.step++;
            this.defer(0, true);
            return;
        }

        this.phoneSwap = null;
        closeInventory();
        if (swap.phase) {
            this.displacedItem = null;
            if (swap.phase === STATES.COMPLETE) return this.continueAfterCompletion();
            this.startCombat(swap.phase, swap.newQuest);
            return;
        }
        const { restoreDisplacedItem, deploy, healing } = this.bossModule.config;
        if ((restoreDisplacedItem || deploy || healing) && swap.itemName) {
            this.displacedItem = { source: swap.target, target: swap.source, itemName: swap.itemName };
        }
        this.transition(STATES.CALL, 0, true);
        this.phoneReadySlot = swap.target - 36;
        ensureHeldSlot(this.phoneReadySlot);
    }

    cancelPhoneSwap() {
        if (!this.phoneSwap) return;
        const mc = Client.getMinecraft();
        if (mc.player && Client.currentGui.get() instanceof InventoryScreen) {
            const container = Player.getContainer();
            if (!mc.player.containerMenu.getCarried().isEmpty() && !container.getStackInSlot(this.phoneSwap.source)) clickSlot(this.phoneSwap.source);
            if (mc.player.containerMenu.getCarried().isEmpty()) closeInventory();
            else this.message('&eAn item is still on the inventory cursor. Place it in a free slot.');
        }
        this.phoneSwap = null;
    }

    callMaddox() {
        const name = cleanLabel(getGuiName());
        if (SLAYER_MENU.test(name)) {
            this.transition(STATES.MENU);
            return;
        }
        this.contactPageClicks = 0;
        if (this.callMethod === 'Abiphone' && ABIPHONE_MENU.test(name)) {
            this.transition(STATES.PHONE, 0, true);
            return;
        }
        if (Client.isInGui()) {
            closeInventory();
            this.defer(150, true);
            return;
        }
        if (this.callMethod === '/call') {
            sendCommand('call maddox', this, isSlayerMenu);
            this.transition(STATES.SLAYER, 0, true);
            return;
        }
        const slot = findItemInHotbar(this.callMethod);
        if (slot === -1) {
            this.phoneSwap = null;
            this.transition(STATES.PREPARE_PHONE);
            return;
        }
        const weapon = this.weapons.find((entry) => entry.slot === slot);
        if (weapon) return this.fail(`The phone is occupying the ${weapon.name}.`);
        if (!ensureHeldSlot(slot) || this.phoneReadySlot !== slot) {
            this.phoneReadySlot = slot;
            this.defer(0, true);
            return;
        }
        if (this.callMethod === 'Abiphone') {
            if (!useAbiphone(this, slot)) return this.fail('Abiphone moved out of the selected slot.');
        } else useItem(this, isSlayerMenu);
        this.transition(this.callMethod === 'Abiphone' ? STATES.PHONE : STATES.SLAYER, 0, true);
    }

    handleMenu() {
        const name = cleanLabel(getGuiName());
        const slayerMenu = SLAYER_MENU.test(name);
        const completed = slayerMenu ? this.findMenuItem('Slayer Quest Complete!') : null;
        if (slayerMenu && !this.autoSlayer) {
            const id = this.findMenuItem('Auto-Slayer')?.item.type?.getRegistryName();
            this.autoSlayer = AUTO_SLAYER_MODES[id];
        }
        if (completed && this.state !== STATES.CLAIM) {
            this.questVerified = false;
            this.questResultPending = false;
            this.questPhase = null;
            this.click(completed, STATES.CLAIM);
            return;
        }
        switch (this.state) {
            case STATES.SLAYER:
            case STATES.PHONE:
                if (slayerMenu) {
                    this.transition(STATES.MENU);
                    return;
                }
                if (this.state === STATES.PHONE && ABIPHONE_MENU.test(name)) {
                    const maddox = this.findMenuItem(MADDOX_CONTACT);
                    if (maddox) {
                        this.click(maddox, STATES.SLAYER);
                        return;
                    }
                    const nextPage = this.findMenuItem(/^next page\b/i);
                    if (nextPage && this.contactPageClicks < MAX_ATTEMPTS) {
                        this.contactPageClicks++;
                        this.click(nextPage, STATES.PHONE);
                        return;
                    }
                    if (Date.now() >= this.deadline) return this.fail('Cannot find Maddox in your Abiphone contacts.');
                }
                break;
            case STATES.MENU:
                if (slayerMenu && this.chooseQuest()) return;
                break;
            case STATES.CLAIM:
                if (slayerMenu && !completed && this.findMenuItem(this.config.boss)) {
                    this.transition(STATES.MENU);
                    return;
                }
                break;
            case STATES.TIERS:
                if (name === this.config.boss) {
                    const tier = this.findMenuItem(this.questName);
                    if (tier) {
                        if (!this.canAfford(tier)) return;
                        if (/not unlocked|requires |must (?:first |reach |complete |slay )/i.test(this.lore(tier))) {
                            this.fail(`${this.questName} is locked. Check the quest requirements.`);
                            return;
                        }
                        this.click(tier, STATES.CONFIRM);
                        return;
                    }
                }
                break;
            case STATES.CANCEL:
            case STATES.CONFIRM:
                if (name === 'Confirm') {
                    const confirm = this.findMenuItem('Confirm');
                    if (confirm) {
                        if (this.state === STATES.CANCEL) this.click(confirm, STATES.SLAYER);
                        else if (this.canAfford(confirm)) this.click(confirm, STATES.ACCEPT);
                        return;
                    }
                }
                break;
            case STATES.ACCEPT:
                if (!Client.isInGui()) {
                    this.startCombat(STATES.MOBS, true);
                    return;
                }
                break;
        }
        if (Date.now() >= this.deadline) this.retryMenu();
    }

    canAfford(entry) {
        if (!/cannot afford (?:this )?quest|cannot afford to start this quest/i.test(this.lore(entry))) return true;
        this.fail('Not enough coins to start the Slayer quest.');
        return false;
    }

    chooseQuest() {
        const ongoing = this.findMenuItem('Ongoing Slayer Quest');
        const category = !ongoing && this.findMenuItem(this.config.boss);
        if (!ongoing && !category) return false;
        if (!this.autoSlayer) {
            if (Date.now() < this.deadline) return false;
            this.autoSlayer = AUTO_SLAYER_MODES['minecraft:red_terracotta'];
            this.message('&eCould not read Auto-Slayer. Calling Maddox after each quest.');
        }
        if (ongoing) {
            const lore = this.lore(ongoing);
            const boss = lore.match(/^Boss:\s*(.+?)\s*$/m)?.[1];
            if (!boss) return false;
            if (cleanLabel(boss) === this.questName && !this.restartQuestPending) {
                const detectedPhase = this.scoreboardPhase();
                if (detectedPhase === STATES.COMPLETE) return false;
                const phase = detectedPhase || this.questPhase;
                if (!phase) return false;
                this.startCombat(phase);
            } else {
                this.questVerified = false;
                this.questResultPending = false;
                this.click(ongoing, STATES.CANCEL);
            }
            return true;
        }
        this.questResultPending = false;
        this.questPhase = null;
        if (this.restartQuestPending) {
            this.stopCombat();
            this.restartQuestPending = false;
            this.recoveringSlayer = false;
            this.forceWarp = false;
            this.warpAttempts = 0;
            this.resetIsland();
            closeInventory();
            this.transition(STATES.STARTING, 5000);
            return true;
        }
        this.questVerified = false;
        this.click(category, STATES.TIERS);
        return true;
    }

    startCombat(phase, newQuest = false) {
        this.lobbyHops = 0;
        this.questVerified = true;
        // Death or a local timeout can clear questVerified before the server reports the result.
        this.questResultPending = true;
        if (this.displacedItem) {
            if (Client.isInGui()) closeInventory();
            this.phoneSwap = { ...this.displacedItem, step: 0, openAttempts: 0, phase, newQuest };
            this.transition(STATES.RESTORE_GEAR, 0, true);
            return;
        }
        this.questPhase = phase;
        const switchingToBoss = this.state === STATES.MOBS && phase === STATES.BOSS;
        if (switchingToBoss) {
            if (!this.pendingBoss) {
                const spawnPoint = this.lastKilledMobPosition;
                const turnToBoss = Math.random() < 0.5 && spawnPoint !== null;
                if (turnToBoss) this.stopCombat();
                this.pendingBoss = {
                    turnToBoss,
                    spawnPoint,
                    rotating: false,
                    readyAt: turnToBoss ? null : Date.now() + this.randomDelay(),
                    deadline: Date.now() + NO_TARGET_TIMEOUT_MS,
                    origin: spawnPoint || { x: Player.getX(), y: Player.getY(), z: Player.getZ() },
                };
            }
            const pending = this.pendingBoss;
            if (pending.turnToBoss && pending.readyAt === null) {
                if (Date.now() >= pending.deadline) {
                    this.questVerified = false;
                    this.message(`&eCould not finish turning toward the last killed mob; returning to ${this.config.area}.`);
                    this.pathTo([this.config.destination], STATES.CALL, this.config.area);
                    return;
                }
                if (!pending.rotating && !Rotations.active) {
                    const { x, y, z } = pending.spawnPoint;
                    const angles = Rotations.getAnglesFromVector([x, y + 1, z]);
                    if (
                        angles &&
                        Rotations.lookAtAngles(
                            angles.yaw + (Math.random() * 2 - 1) * BOSS_TURN_JITTER_DEGREES,
                            angles.pitch + (Math.random() * 2 - 1) * BOSS_TURN_JITTER_DEGREES,
                            { ...this.config.bossRotation, onCancel: () => (pending.rotating = false) }
                        )
                    ) {
                        pending.rotating = true;
                        Rotations.onComplete(() => {
                            if (!this.enabled || this.state !== STATES.MOBS || this.pendingBoss !== pending) return;
                            pending.rotating = false;
                            pending.readyAt = Date.now();
                        });
                    }
                }
                return;
            }
            if (Date.now() < pending.readyAt) return;
        }
        const bossOrigin = this.pendingBoss?.origin || this.lastKilledMobPosition || { x: Player.getX(), y: Player.getY(), z: Player.getZ() };
        const autoRestart = newQuest && [STATES.MOBS, STATES.BOSS, STATES.CALL].includes(this.state);
        this.stopCombat();
        if (newQuest || (phase === STATES.BOSS && this.mobQuest)) {
            this.noTargetAttempts = 0;
            this.mobQuest = null;
        }
        if (phase === STATES.MOBS) {
            this.mobQuest ??= { best: null, stalled: false };
            this.mobQuest.since = null;
        }
        if (Client.isInGui()) closeInventory();
        this.menuAttempts = 0;
        if (!newQuest) this.staleScoreboardPhase = null;
        else if (this.activeScoreboardPhase() === STATES.COMPLETE) this.staleScoreboardPhase = STATES.COMPLETE;
        this.combatOptions = {
            owner: this,
            rotation: this.mobRotation,
            slayerMobs: { priority: new Set(), nextSelectionAt: 0 },
            roam: true,
            preferMelee: true,
            smoothApproach: true,
            findMobExit,
            keepTargetAirborne: true,
            allowWarpStarts: false,
            boundaryCheck: this.config.boundaryCheck,
            avoidPoints: this.config.avoidPoints,
            travelClicks: true,
            blacklistOnPathFailure: true,
        };
        if (phase === STATES.MOBS && !this.pendingFailsafe && !this.pendingLobbySwitch && this.checkPopulation('quest', newQuest)) return;
        if (phase === STATES.BOSS) this.bossModule.start(bossOrigin);
        ensureHeldSlot(phase === STATES.MOBS ? this.mobSlot : this.combatSlot);
        if (autoRestart || switchingToBoss || (phase === STATES.BOSS && this.config.resumeBossImmediately)) {
            this.setReadyAt(Date.now());
        } else this.defer();
        this.enterState(phase);
        this.bossStartedAt = this.readyAt;
    }

    activeScoreboardPhase(requireProgress = false) {
        const phase = this.scoreboardPhase(requireProgress);
        // Quest completion chat can arrive before the previous boss disappears from the scoreboard.
        if (phase === this.staleScoreboardPhase) return null;
        this.staleScoreboardPhase = null;
        return phase;
    }

    scoreboardPhase(requireProgress = false) {
        this.questProgress = null;
        const lines = (Scoreboard.getLines() || []).map((line) => cleanLabel(line?.getName?.() ?? line));
        const heading = lines.findIndex((line) => /\bSlayer Quest\b/i.test(line));
        if (heading === -1) return null;
        const quest = lines.slice(heading, heading + 4);
        if (quest.some((line) => /\bBoss slain\s*!/i.test(line))) return STATES.COMPLETE;
        if (quest.some((line) => /\b(?:Slay the boss|Boss spawning)\b/i.test(line))) {
            return this.serverRestartPending || this.serverRestartHandled ? STATES.MOBS : STATES.BOSS;
        }
        if (requireProgress || this.state === STATES.MOBS) {
            const title = quest.find((line) => / [IVX]+$/i.test(line))?.replace(/^Slayer Quest:\s*/i, '');
            if (title && title.toLowerCase() !== this.questName.toLowerCase()) return requireProgress ? null : STATES.MOBS;
            const progress = quest.join(' ').match(/\b([\d,.]+[kmb]?)\s*\/\s*([\d,.]+[kmb]?)\s*\)?\s*(?:Combat(?: XP)?|Kills?)\b/i);
            const ratio = progress ? progressValue(progress[1]) / progressValue(progress[2]) : NaN;
            if (Number.isFinite(ratio)) this.questProgress = Math.min(1, ratio);
            if (requireProgress && (!Number.isFinite(ratio) || ratio >= 1)) return null;
        }
        return STATES.MOBS;
    }

    rememberMobKill(entity) {
        if (this.state !== STATES.MOBS || this.pendingBoss) return;
        if (!sameEntityInstance(entity, this.lastMobTarget) && !sameEntityInstance(entity, CombatBot.target)) return;
        this.mobProgress = null;
        if (this.questProgress === null) this.recordMobProgress();
        const position = CombatBot.getTargetPosition(entity);
        if (position) this.lastKilledMobPosition = position;
        if (sameEntityInstance(entity, this.lastMobTarget)) this.lastMobTarget = null;
    }

    recordMobProgress() {
        this.noTargetSince = null;
        this.noTargetAttempts = 0;
        this.mobQuest.stalled = false;
        this.mobQuest.since = Date.now();
        this.mobProgress = null;
    }

    mobStallTime() {
        const now = Date.now();
        const quest = this.mobQuest;
        if (!CombatBot.enabled || quest.since === null) quest.since = now;
        // A missing sidebar or reopening the same quest must not turn an old score into new progress.
        if (this.questProgress !== null && (quest.best === null || this.questProgress > quest.best)) {
            if (quest.best !== null) this.recordMobProgress();
            quest.best = this.questProgress;
        }
        const last = this.mobProgress;
        const x = Player.getX();
        const y = Player.getPlayer().onGround() ? Player.getY() : null;
        const z = Player.getZ();
        // A jump can carry us onto a nearby stair and straight back into the same corner.
        const height = y !== null && last?.y != null ? Math.abs(y - last.y) : 0;
        const distance = last ? Math.max(Math.hypot(x - last.x, z - last.z), height) : 0;
        if (!CombatBot.enabled || !last || distance >= MOB_PROGRESS_DISTANCE) {
            this.mobProgress = { x, y, z, at: now, movedAt: now, best: 0 };
            return 0;
        }
        // Slow turns can make real progress before reaching the full retry threshold.
        if (distance >= last.best + 0.5) {
            last.best = distance;
            last.movedAt = now;
        }
        last.y ??= y;
        return now - last.at;
    }

    tickCombat(guiReady) {
        if (this.state === STATES.MOBS && !this.pendingBoss) {
            for (const target of [this.lastMobTarget, CombatBot.target]) {
                const entity = target?.toMC ? target.toMC() : target;
                // CT also reports isDead() for a healthy entity that left client tracking range.
                if (entity?.isDeadOrDying()) this.rememberMobKill(target);
                else if (target === this.lastMobTarget && !isLoadedEntity(entity)) this.lastMobTarget = null;
            }
            if (CombatBot.isCombatTargetCandidate(CombatBot.target, true)) this.lastMobTarget = CombatBot.target;
        }
        const phase = this.activeScoreboardPhase();
        if (phase === STATES.COMPLETE) return this.finishQuest();
        if (this.state === STATES.MOBS && (phase === STATES.BOSS || this.pendingBoss)) {
            this.startCombat(STATES.BOSS);
            if (this.state !== STATES.MOBS || this.pendingBoss?.turnToBoss) return;
        }
        if (this.state === STATES.BOSS && Date.now() - this.bossStartedAt > 300000) {
            this.recoverSlayer('The Slayer boss fight timed out.');
            return;
        }
        if (Client.isInGui()) {
            if (this.state === STATES.BOSS) this.bossModule.pause();
            else if (CombatBot.failsafeRun?.parent?.module === this) CombatBot.toggle(false, true);
            this.noTargetSince = null;
            if (guiReady && this.isSlayerGui(getGuiName())) {
                closeInventory();
                this.defer(0, true);
            }
            return;
        }
        // A confirmed change already queued the exit. Keep the fight running until the boss phase ends.
        if (!this.pendingDirectExit && this.isFailsafeEnabled('Item Change') && this.checkWeaponChange()) {
            if (!this.enabled) return;
            if (this.state === STATES.BOSS) this.bossModule.pause();
            else if (CombatBot.failsafeRun?.parent?.module === this) CombatBot.toggle(false, true);
            return;
        }
        if (this.state === STATES.MOBS && !Pathfinder.isPathing() && Player.getHeldItemIndex() !== this.mobSlot) {
            CombatBot.toggle(false, true);
            ensureHeldSlot(this.mobSlot);
            this.defer();
            return;
        }
        if (CombatBot.enabled && !CombatBot.isParentManaged) CombatBot.toggle(false);
        const hunting = this.state === STATES.MOBS && !this.pendingBoss;
        const stalled = hunting ? this.mobStallTime() : 0;
        this.combatOptions.recover = hunting && Date.now() - this.mobProgress.movedAt >= MOB_RECOVERY_DELAY_MS;
        if (stalled >= NO_TARGET_TIMEOUT_MS) return this.retryNoTarget(NO_TARGET_TIMEOUT_MS, 'No Slayer movement or attacks');
        if (hunting && Date.now() - this.mobQuest.since >= MOB_QUEST_TIMEOUT_MS) return this.retryNoTarget(MOB_QUEST_TIMEOUT_MS, 'No Slayer quest progress');
        let hasTarget;
        if (this.state === STATES.BOSS) hasTarget = this.bossModule.tick();
        else {
            const mobs = this.combatOptions.slayerMobs;
            mobs.bonus = 10 * Math.max(0, 1 - (this.questProgress ?? 0) / 0.8);
            const targets = CombatBot.findMob(this.config, null, mobs.priority);
            hasTarget = CombatBot.fightExternalTargets(targets, this.combatOptions);
        }
        if (this.pendingBoss) this.noTargetSince = null;
        else if (hasTarget) {
            this.noTargetSince = null;
            if (this.state === STATES.BOSS) this.noTargetAttempts = 0;
        } else if (this.noTargetSince === null) this.noTargetSince = Date.now();
        else {
            const timeout = this.state === STATES.BOSS ? BOSS_NO_TARGET_TIMEOUT_MS : NO_TARGET_TIMEOUT_MS;
            if (Date.now() - this.noTargetSince >= timeout) this.retryNoTarget(timeout);
        }
    }

    retryNoTarget(timeout, stallReason = null) {
        this.questVerified = false;
        if (stallReason && this.mobQuest) this.mobQuest.stalled = true;
        const stalled = !!this.mobQuest?.stalled;
        this.noTargetAttempts = Math.min(this.noTargetAttempts + 1, MAX_NO_TARGET_ATTEMPTS);
        const problem = timeout ? `${stallReason || 'No Slayer target'} for ${timeout / 1000} seconds. ${this.locationDetails()}` : stallReason;
        const reason = `${problem} (${this.noTargetAttempts}/${MAX_NO_TARGET_ATTEMPTS})`;
        if (this.noTargetAttempts === 1) {
            this.message(`&e${reason} Returning to ${this.config.area} to retry.`);
            this.pathTo([this.config.destination], STATES.CALL, this.config.area);
            this.warpIfTrapped = stalled;
        } else if (this.noTargetAttempts === 2) {
            this.message(`&e${reason} Warping to ${this.config.island}, then returning to ${this.config.area} to retry.`);
            this.stopCombat();
            this.recoveringSlayer = true;
            this.forceWarp = true;
            this.warpAttempts = 0;
            this.transition(STATES.WARP);
        } else if (stalled) {
            this.fail(reason);
        } else {
            this.message(`&e${reason} Cancelling the quest and returning to the initial stage.`);
            this.restartQuestPending = true;
            this.beginMenu(true);
        }
    }

    finishQuest() {
        if (!this.questResultPending) return;
        if (this.state !== STATES.BOSS && !this.pendingBoss && Date.now() - this.lastCompletedAt < DUPLICATE_COMPLETION_MS) {
            if (this.scoreboardPhase() === STATES.COMPLETE) this.staleScoreboardPhase = STATES.COMPLETE;
            return;
        }
        this.questResultPending = false;
        this.lastCompletedAt = Date.now();
        OverlayManager.incrementTrackedValue(this.oid, 'questsCompleted');
        this.staleScoreboardPhase = this.scoreboardPhase();
        this.questVerified = false;
        this.questPhase = null;
        if (this.state === STATES.MOBS || this.state === STATES.BOSS) return this.continueAfterCompletion();
        if (this.phoneSwap && this.phoneSwap.phase) this.phoneSwap.phase = STATES.COMPLETE;
    }

    continueAfterCompletion() {
        if (this.pendingFailsafe === 'exit') return this.executePendingExit();
        if (!this.pendingFailsafe && !this.pendingLobbySwitch && this.checkPopulation('completed')) return;
        if (this.autoSlayer.afterSuccess) return this.startCombat(STATES.MOBS, true);
        this.beginMenu(true);
    }

    onChat(message) {
        if (!this.enabled) return;
        for (const line of message.split(/\r?\n/)) {
            if (!this.enabled) break;
            this.onQuestLine(
                line
                    .trim()
                    .replace(/\s+/g, ' ')
                    .replace(/^Auto-Slayer:\s*/i, '')
            );
        }
    }

    onQuestLine(message) {
        if (/^You cannot afford to start this quest!/i.test(message)) return this.fail('Not enough coins to start the Slayer quest.');
        if (/^☠ You /i.test(message)) return this.onPlayerDeath();
        if (this.state === STATES.ACCEPT && /^SLAYER QUEST STARTED!/i.test(message)) return this.startCombat(STATES.MOBS, true);
        if (!this.questResultPending) return;
        if (/^SLAYER QUEST FAILED!/i.test(message)) {
            this.questResultPending = false;
            OverlayManager.incrementTrackedValue(this.oid, 'questsFailed');
            if (this.questVerified) this.recoverSlayer('The Slayer quest failed.', true);
        } else if (/^(?:NICE! SLAYER BOSS SLAIN!|SLAYER QUEST COMPLETED?!)/i.test(message)) this.finishQuest();
    }

    onWorldChange() {
        if (!this.enabled) return;
        this.lobbyIntensity = 0;
        this.pendingLobbySwitch = null;
        if (this.pendingFailsafe === 'lobby') this.pendingFailsafe = null;
        const starting = this.state === STATES.STARTING;
        this.stopCombat();
        this.phoneSwap = null;
        this.questVerified = false;
        this.questResultPending = false;
        this.staleScoreboardPhase = null;
        this.resetIsland();
        resetAreaCache();
        this.transition(starting ? STATES.STARTING : STATES.ISLAND, 5000);
    }
}

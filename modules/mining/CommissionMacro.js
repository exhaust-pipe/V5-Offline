import { OverlayManager } from '../../gui/OverlayUtils';
import { notificationManager } from '../../gui/NotificationManager';
import { CommissionClaimer } from '../../utils/CommissionUtils';
import { isDirectExit, resetMacroIntensity, updateMacroIntensity } from '../../utils/MacroIntensity';
import { MathUtils } from '../../utils/Math';
import { MacroState } from '../../utils/MacroState';
import { MiningUtils, reportMissingRefuelTool } from '../../utils/MiningUtils';
import { ModuleBase } from '../../utils/ModuleBase';
import { finiteNumber } from '../../utils/NumberUtils';
import { FastEtherwarp } from '../../utils/FastEtherwarp';
import Pathfinder from '../../utils/pathfinder/PathFinder';
import { expectGui } from '../../utils/player/ExpectedActions';
import { clickTradeSlot } from '../../utils/player/TradeSync';
import { Guis, toolId } from '../../utils/player/Inventory';
import { manager } from '../../utils/SkyblockEvents';
import { TabListUtils } from '../../utils/TabListUtils';
import { Mouse } from '../../utils/Ungrab';
import { Utils } from '../../utils/Utils';
import { CombatBot } from '../combat/CombatBot';
import { COMMISSION_DATA, EMISSARY_LOCATIONS, MOB_CONFIGS, TRASH_ITEMS } from './CommissionData';
import { MiningBot } from './MiningBot';

const STATES = {
    IDLE: 'Idle',
    CHOOSING: 'Choosing Commission',
    TRAVELING: 'Traveling to Location',
    WAITING_GUI_CLOSE: 'Closing GUI',
    MINING: 'Mining',
    SLAYER: 'Killing Mobs',
    SELLING: 'Selling Items',
    REFUELING: 'Refueling Drill',
    CLAIMING: 'Claiming Rewards',
    SWITCHING: 'Switching Server',
};
const TRAVEL_MODES = ['Walk', 'Fast Etherwarp'];

class CommissionMacro extends ModuleBase {
    constructor() {
        super({
            name: 'Commission Macro',
            subcategory: 'Mining',
            description: 'Completes Commissions for you',
            tooltip: 'Completes Commissions for you (Dwarven).',
            theme: '#4cdfd2',
            autoDisableOnWorldUnload: false,
            isMacro: true,
        });
        this.bindToggleKey();

        this.currentState = STATES.IDLE;
        this.travelMode = TRAVEL_MODES[0];
        this.avoidanceRadius = 10;
        this.goblinWeaponSlot = 1;
        this.pauseTicks = 0;
        this.pathingAvoidanceBreachAt = null;
        this.lastAvoidanceRepathAt = 0;
        this.currentPathWaypoint = null;
        this.currentPathWaypoints = [];
        this.transitionDelay = { low: 1, high: 3 };
        this.occupancyCheckInterval = { low: 5, high: 10 };
        this.transitionReadyAt = 0;
        this.pendingStateAction = null;
        this.commissionCompletionAt = null;
        this.stateRevision = 0;
        this.lobbySwitch = null;
        this.miningWaypoint = null;
        this.nextOccupancyCheckAt = 0;
        this.choosingMiningSpot = false;

        this.commissions = [];
        this.currentCommission = null;
        this.currentMobConfig = null;
        this.mobWhitelist = new Set();
        this.savedState = null;
        this.awaitingTabUpdate = false;
        this.ignoreTabUpdatesUntil = 0;
        this.lastCommissionSyncSource = null;
        this.travelPurpose = null;

        this.drill = null;
        this.pickaxe = null;
        this.weapon = null;
        this.isActualDrill = false;
        this.miningSpeed = 0;
        this.lastCompletedCommissionName = null;
        this.lastCommissionName = null;
        this.claimMethodReady = false;
        this.claimMethod = null;
        this.commissionClaimer = new CommissionClaimer({
            owner: this,
            getLocations: () => this.getAvailableEmissaryLocations(),
            ensureToolEquipped: () => this.ensureDrillEquippedForEmissaryClaim(),
            isClaiming: () => this.enabled && this.currentState === STATES.CLAIMING,
            delay: (ticks) => this.delay(ticks),
            onClaimsExhausted: (container) => {
                this.updateCommissionsFromGui(container);
                Guis.closeInv();
                this.setState(STATES.WAITING_GUI_CLOSE);
            },
            onPathStart: () => {
                this.travelPurpose = 'EMISSARY';
            },
            onPathFailed: () => this.setState(STATES.CHOOSING),
            onInteractionFailed: (attempts) => {
                const reason = `Failed to open Commissions after ${attempts} NPC interaction attempts.`;
                const hint = 'Make sure you have unlocked an Emissary before using Commission Macro.';
                this.message(`&c${reason} ${hint} Stopping macro.`);
                notificationManager.add('Commission claim failed', `${reason} ${hint}`, 'ERROR', '7000');
                this.toggle(false);
            },
            onClaimFailed: (reason) => {
                this.message(`&c${reason} Stopping macro.`);
                notificationManager.add('Commission reward claim failed', reason, 'ERROR', '7000');
                this.toggle(false);
            },
            getTravelMode: () => this.travelMode,
        });

        this.addMultiToggle(
            'Travel Mode',
            TRAVEL_MODES,
            true,
            (selected) => {
                const enabled = Array.isArray(selected) ? selected.find((item) => item.enabled) : null;
                this.travelMode = enabled?.name || TRAVEL_MODES[0];
            },
            'How the macro travels to commission locations.',
            TRAVEL_MODES[0]
        );

        this.createOverlay(
            [
                {
                    title: 'Status',
                    data: {
                        State: () => this.currentState,
                        Commission: () => this.currentCommission?.name || 'None',
                        Progress: () => this.getCommissionProgressDisplay(),
                        Tool: () => this.getTruncatedToolName(),
                        'Lobby intensity': () => `${this.lobbyIntensity ?? 0}/${this.lobbyThreshold}${this.pendingLobbySwitch ? ' (pending)' : ''}`,
                        'Exit intensity': () => `${this.exitIntensity ?? 0}/${this.exitThreshold}`,
                    },
                },
                {
                    title: 'Profits',
                    data: {
                        'Completed Commissions': () => this.getCompletedCommissions(),
                        'Last Commission': () => this.getLastCommissionDisplay(),
                        'Commissions/hr': () => this.getCommissionsPerHourDisplay(),
                    },
                },
            ],
            {
                sessionTrackedValues: {
                    commissionsCompleted: 0,
                },
            }
        );

        this.on('step', () => {
            const newCommissions = TabListUtils.readCommissions();
            this.updateCommissionsIfChanged(newCommissions);
        }).setDelay(1);

        this.on('tick', () => this.runLogic());

        manager.subscribe('commissioncomplete', () => {
            if (!this.enabled) return;
            OverlayManager.incrementTrackedValue(this.oid, 'commissionsCompleted');
            this.onCommissionComplete();
        });

        manager.subscribe('fullinventory', () => {
            if (this.enabled && this.currentState === STATES.MINING) this.onInventoryFull();
        });

        manager.subscribe('emptydrill', () => {
            if (this.enabled && (this.currentState === STATES.MINING || this.currentState === STATES.CLAIMING)) this.onDrillEmpty();
        });

        manager.subscribe('death', () => {
            if (this.enabled) this.onWorldTransition(10);
        });

        manager.subscribe('serverchange', () => {
            if (this.enabled) this.onWorldTransition();
        });

        this.on('worldUnload', () => {
            this.onWorldTransition();
        });

        const intensitySlider = (title, field, min, max, value, description) => {
            this[field] = value;
            this.addSlider(title, min, max, value, (input) => (this[field] = Math.max(min, Math.min(max, finiteNumber(input, value)))), description);
        };
        intensitySlider(
            'Lobby Failsafe Threshold',
            'lobbyThreshold',
            1,
            1000,
            100,
            'Chat Mention and Player Grief count toward a lobby switch. Returning to the Dwarven Mines clears this counter.'
        );
        intensitySlider(
            'Exit Failsafe Threshold',
            'exitThreshold',
            1,
            1000,
            150,
            'Stop at this intensity, including points from repeated deaths. Item Change and Slot Change stop the macro immediately.'
        );
        intensitySlider(
            'Intensity Decay per 10s',
            'intensityDecay',
            0,
            50,
            5,
            'Subtract this amount from both counters every 10 seconds. Set to 0 to disable decay.'
        );
        this.addRangeSlider(
            'Transition Delay (s)',
            0,
            15,
            this.transitionDelay,
            (value) => {
                this.transitionDelay = value;
            },
            'Random delay before changing activities or switching servers. Completed tasks keep running during this delay; arriving at a task starts it immediately.'
        );
        this.addRangeSlider(
            'Mining Spot Check Interval (s)',
            1,
            30,
            this.occupancyCheckInterval,
            (value) => {
                this.occupancyCheckInterval = value;
            },
            'Random interval between occupied-spot checks while Mining Bot is running.'
        );

        this.addSlider(
            'Avoidance Radius',
            0,
            30,
            10,
            (value) => {
                this.avoidanceRadius = value;
            },
            'How close players/Star Sentries can be to a mining spot before it is considered occupied.'
        );

        this.addSlider(
            'Weapon Slot (Goblin)',
            1,
            8,
            1,
            (value) => {
                this.goblinWeaponSlot = value;
            },
            'Hotbar slot with weapon for Goblin Slayer and Treasure Hoarder Puncher (1-8)'
        );
    }

    getCommissionProgressDisplay() {
        const currentCommName = this.currentCommission?.name || 'None';
        const currentCommData = this.commissions.find((c) => c.name === currentCommName);
        const currentProgress = currentCommData?.progress || 0;
        return currentProgress === 1 ? 'DONE' : `${(currentProgress * 100).toFixed(0)}%`;
    }

    getLastCommissionDisplay() {
        return this.lastCommissionName || 'None';
    }

    getCompletedCommissions() {
        return OverlayManager.getTrackedValue(this.oid, 'commissionsCompleted', 0);
    }

    getCommissionsPerHourDisplay() {
        const elapsedMs = MacroState.getModuleElapsedMs(this.name);
        if (elapsedMs <= 0) return '0.00';
        const hours = elapsedMs / 3600000;
        const rate = this.getCompletedCommissions() / hours;
        if (!Number.isFinite(rate)) return '0.00';
        return rate.toFixed(2);
    }

    getTruncatedToolName() {
        const toolInfo = this.getToolDisplay();
        const maxLen = 45;
        let name = toolInfo.name;
        if (name.length > maxLen) {
            name = name.substring(0, maxLen - 2) + '..';
        }
        return name;
    }

    getToolDisplay() {
        if (this.currentState === STATES.SLAYER && this.isWeaponSlayerCommission() && this.weapon) {
            return {
                type: 'Weapon',
                name: this.weapon.name,
            };
        }

        if (this.drill) {
            const fullName = ChatLib.removeFormatting(this.drill.item.getName());
            if (this.isActualDrill) {
                return {
                    type: 'Drill',
                    name: fullName,
                };
            }
            return {
                type: 'Pickaxe',
                name: fullName,
            };
        }

        return {
            type: 'None',
            name: 'None',
        };
    }

    isWeaponSlayerCommission(name = this.currentCommission?.name) {
        return name === 'Goblin Slayer' || name === 'Treasure Hoarder Puncher';
    }

    onEnable() {
        resetMacroIntensity(this);
        this.pendingLobbySwitch = null;
        this.message('&aEnabled');

        const drills = MiningUtils.getDrills();
        this.drill = drills.drill;
        this.pickaxe = this.drill;

        if (!this.drill) {
            if (this.isFailsafeEnabled('Item Change')) return this.emitFailsafe('Item Change', 'No mining tool available in the hotbar.');
            this.message('&cNo drill or pickaxe found in hotbar!');
            this.toggle(false);
            return;
        }

        const itemName = ChatLib.removeFormatting(this.drill.item.getName());
        this.isActualDrill = itemName.includes('Drill') || itemName.includes('Gauntlet');

        this.weapon = this.getWeaponFromSlot();
        if (!this.weapon) {
            notificationManager.add(
                `No weapon found in slot ${this.goblinWeaponSlot}`,
                'Goblin and Treasure Hoarder commissions will be skipped.',
                'ERROR',
                '5000'
            );
        }

        this.miningSpeed = MiningUtils.getMiningSpeed('Dwarven Mines');
        if (!this.miningSpeed) {
            notificationManager.add('No mining speed saved!', "Run '/v5 mining stats' first.", 'ERROR', '5000');
            this.toggle(false);
            return;
        }

        Mouse.ungrab();
        this.resetState();
        this.beginClaimMethodSetup();
    }

    getProtectedHotbarSlots() {
        return [...new Set([this.drill?.slot, this.pickaxe?.slot, this.weapon?.slot])].filter((slot) => slot != null && slot >= 0 && slot <= 8);
    }

    beginClaimMethodSetup() {
        this.claimMethodReady = false;
        this.claimMethod = null;

        const protectedSlots = this.getProtectedHotbarSlots();
        this.commissionClaimer.beginClaimMethodSetup((method) => {
            if (!this.enabled) return;
            this.claimMethod = method;
            this.claimMethodReady = true;
            this.message(`&aCommission claim method: &b${method}`);
        }, protectedSlots);
    }

    onDisable() {
        resetMacroIntensity(this);
        this.pendingLobbySwitch = null;
        this.message('&cDisabled');
        this.resetState();
        this.claimMethodReady = false;
        this.claimMethod = null;
        this.commissionClaimer.clearClaimMethod();

        Mouse.regrab();
    }

    resetState() {
        this.stateRevision++;
        this.cancelRefuel?.();
        this.cancelRefuel = null;
        this.pendingStateAction = null;
        this.commissionCompletionAt = null;
        this.transitionReadyAt = 0;
        this.lobbySwitch = null;
        this.miningWaypoint = null;
        this.nextOccupancyCheckAt = 0;
        this.choosingMiningSpot = false;
        this.currentState = STATES.IDLE;
        this.commissions = [];
        this.currentCommission = null;
        this.currentMobConfig = null;
        this.mobWhitelist.clear();
        this.savedState = null;
        this.travelPurpose = null;
        this.pauseTicks = 0;
        this.awaitingTabUpdate = false;
        this.ignoreTabUpdatesUntil = 0;
        this.lastCommissionSyncSource = null;
        this.lastCompletedCommissionName = null;
        this.lastCommissionName = null;
        this.commissionClaimer.reset();
        this.areaCheckTime = null;
        this.pathingAvoidanceBreachAt = null;
        this.lastAvoidanceRepathAt = 0;
        this.currentPathWaypoint = null;
        this.currentPathWaypoints = [];

        this.stopWorker(MiningBot);
        this.stopWorker(CombatBot);
        FastEtherwarp.cancel(true);
        Pathfinder.resetPath(true);
    }

    stopWorker(worker) {
        if (worker.failsafeRun?.parent?.module === this) worker.toggle(false, true);
    }

    setState(newState, onReady = null, withDelay = true) {
        if (this.currentState === STATES.CLAIMING && newState !== STATES.CLAIMING) this.commissionClaimer.reset();
        this.stateRevision++;
        this.commissionCompletionAt = null;
        this.choosingMiningSpot = false;
        this.currentState = newState;
        this.pendingStateAction = onReady;
        this.transitionReadyAt = withDelay ? Date.now() + this.randomIntervalMs(this.transitionDelay, 1, 3) : 0;
    }

    randomIntervalMs(range, defaultLow, defaultHigh) {
        const low = Math.max(0, finiteNumber(range?.low, defaultLow));
        const high = Math.max(0, finiteNumber(range?.high, defaultHigh));
        return (Math.min(low, high) + Math.random() * Math.abs(high - low)) * 1000;
    }

    isExpectedTeleport(details) {
        return (
            (this.currentState === STATES.TRAVELING || this.currentState === STATES.CLAIMING) &&
            this.travelMode !== 'Walk' &&
            FastEtherwarp.isExpectedTeleport(details)
        );
    }

    onFailsafeTrigger(event) {
        if (!this.enabled) return;
        if (isDirectExit(event)) return this.stopForFailsafe(event.reason, event.type);
        if (event.infoOnly) return;
        if (event.scope === 'global') return this.updateIntensity(event);
        const { type, reason, details, source } = event;
        if ((type === 'GUI Open' && details.timedOut) || (type === 'Blocks Not Breaking' && source === MiningBot.name)) {
            this.stopForFailsafe(source === this.name ? reason : `${source} - ${reason}`, type);
        }
    }

    updateIntensity(event) {
        updateMacroIntensity(this, event);
        if (this.exitIntensity >= this.exitThreshold) {
            return this.stopForFailsafe(`Exit intensity reached ${this.exitIntensity}/${this.exitThreshold}.`, 'Exit Threshold');
        }
        // A switch may need to wait for refueling or respawn. Decay must not cancel it during that wait.
        if (!this.lobbySwitch && !this.pendingLobbySwitch && this.lobbyIntensity >= this.lobbyThreshold) {
            this.pendingLobbySwitch = `Lobby intensity reached ${this.lobbyIntensity}/${this.lobbyThreshold}.`;
        }
    }

    onWorldTransition(delay = 67) {
        const lobbySwitch = this.lobbySwitch;
        this.resetState();
        if (!this.claimMethodReady) this.beginClaimMethodSetup();
        this.delay(delay);
        if (lobbySwitch) {
            this.lobbySwitch = lobbySwitch;
            this.setState(STATES.SWITCHING);
        }
    }

    runLogic() {
        if (!this.enabled) return;
        this.updateIntensity();
        if (!this.enabled || !World.isLoaded() || !Player.getPlayer()) return;

        if (!this.claimMethodReady) {
            this.commissionClaimer.handleClaimMethodSetup();
            return;
        }

        const paused = [STATES.WAITING_GUI_CLOSE, STATES.SLAYER, STATES.MINING].includes(this.currentState) && Client.isInGui();
        this.checkUnexpectedGui(paused && !Client.isInChat() && MiningBot.failsafeRun?.parent !== this.failsafeRun);
        if (!this.enabled) return;
        if (paused) {
            this.stopWorker(CombatBot);
            return;
        }

        if (!MiningBot.enabled || MiningBot.failsafeRun?.parent === this.failsafeRun) MiningBot.setCost(MiningBot.mithrilCosts);

        if (this.commissionCompletionAt !== null && Date.now() >= this.commissionCompletionAt) {
            this.finishCommission(true);
            return;
        }

        this.commissionClaimer.cancelNpcRotationIfPathing();

        if (this.pauseTicks > 0) {
            this.pauseTicks--;
            return;
        }
        if (this.pendingLobbySwitch && this.currentState !== STATES.REFUELING && Utils.area() === 'Dwarven Mines') {
            this.reportFailsafeAction('Lobby Threshold', this.pendingLobbySwitch, 'Switching lobby', 'warning');
            return this.requestServerSwitch(this.pendingLobbySwitch);
        }
        if (Date.now() < this.transitionReadyAt) return;
        if (this.pendingStateAction) {
            const action = this.pendingStateAction;
            this.pendingStateAction = null;
            action();
            return;
        }
        this.handlePathingAvoidance();

        switch (this.currentState) {
            case STATES.IDLE:
                this.handleIdle();
                break;
            case STATES.CHOOSING:
                this.handleChoosing();
                break;
            case STATES.WAITING_GUI_CLOSE:
                this.handleWaitingGuiClose();
                break;
            case STATES.SLAYER:
                this.handleSlayer();
                break;
            case STATES.MINING:
                this.handleMining();
                break;
            case STATES.SWITCHING:
                this.handleServerSwitch();
                break;
            case STATES.SELLING:
                this.handleSelling();
                break;
            case STATES.CLAIMING:
                this.handleClaiming();
                break;
            default:
                break;
        }
    }

    handleIdle() {
        this.setState(STATES.CHOOSING);
    }

    handleChoosing(withDelay = true) {
        const area = Utils.area();
        const now = Date.now();
        if (area !== 'Dwarven Mines') {
            if (!this.areaCheckTime) {
                this.message('&eNot in Dwarven Mines, warping...');
                ChatLib.command('warpforge');
                this.areaCheckTime = now;
                return;
            }
            if (now - this.areaCheckTime > 10000) {
                ChatLib.command('warpforge');
                this.areaCheckTime = now;
            }
            return;
        }
        this.areaCheckTime = null;

        const newCommissions = TabListUtils.readCommissions();
        this.updateCommissionsIfChanged(newCommissions);

        if (this.shouldWaitForLastCompleted()) return;
        if (this.awaitingTabUpdate) return;

        const completedCommission = this.findCompletedCommission();
        if (completedCommission) {
            if (
                this.lastCompletedCommissionName &&
                completedCommission.name === this.lastCompletedCommissionName &&
                this.ignoreTabUpdatesUntil &&
                now < this.ignoreTabUpdatesUntil
            ) {
                this.awaitingTabUpdate = true;
                return;
            }
            this.currentCommission = completedCommission;
            this.onCommissionComplete();
            return;
        }

        const activeCommissions = this.getActiveCommissions();
        if (activeCommissions.length === 0) {
            this.message('No commissions detected.');
            this.message('Ensure commissions are enabled in /tab');
            this.message('You might have to speak to the king first.');
            this.toggle(false);
            return;
        }

        const supportedTasks = this.getSupportedTasks(activeCommissions);
        if (supportedTasks.length === 0) {
            this.message('&eNo supported commissions available.');
            this.toggle(false);
            return;
        }

        const avoidEntities = this.getAvoidanceEntities();
        const chosenCommission = this.findAvailableCommission(supportedTasks, avoidEntities);

        if (chosenCommission) {
            this.startCommission(chosenCommission, withDelay);
        } else {
            this.handleNoAvailableSpots();
        }
    }

    shouldWaitForLastCompleted() {
        if (!this.lastCompletedCommissionName) return false;
        const staleCommission = this.commissions.find((c) => c.name === this.lastCompletedCommissionName && c.progress > 0);
        if (staleCommission && staleCommission.progress === 1) return true;
        if (staleCommission && staleCommission.progress < 1) {
            this.lastCompletedCommissionName = null;
            return false;
        }
        this.lastCompletedCommissionName = null;
        return false;
    }

    findCompletedCommission() {
        return this.commissions.find((c) => {
            if (c.progress !== 1) return false;
            return COMMISSION_DATA.some((d) => d.names.includes(c.name));
        });
    }

    getActiveCommissions() {
        return this.commissions.filter((c) => c.progress < 1);
    }

    getSupportedTasks(activeCommissions) {
        return activeCommissions
            .map((tabComm) => this.mergeCommissionData(tabComm))
            .filter((task) => this.isSupportedTask(task))
            .sort((a, b) => a.cost - b.cost);
    }

    mergeCommissionData(tabComm) {
        const data = COMMISSION_DATA.find((d) => d.names.includes(tabComm.name));
        if (!data) return null;

        const merged = { ...tabComm, ...data };

        if (data.useAllMiningWaypoints) {
            merged.waypoints = COMMISSION_DATA.filter((d) => d.type === 'MINING' && !d.useAllMiningWaypoints).reduce((acc, d) => acc.concat(d.waypoints), []);
        }

        return merged;
    }

    isSupportedTask(task) {
        if (!task) return false;

        if (task.type === 'MINING') {
            return !task.name.includes('Goblin') || !!this.weapon;
        }

        if (task.type === 'SLAYER') {
            return !this.isWeaponSlayerCommission(task.name) || !!this.weapon;
        }

        return false;
    }

    getAvoidanceEntities() {
        if (this.avoidanceRadius <= 0) return [];
        return World.getAllPlayers().filter((entity) => {
            if (entity.getUUID().equals(Player.getUUID())) return false;

            const isPlayer = entity.getUUID().version() === 4;
            const isCrystalSentry = entity.getName().includes('Crystal Sentry');
            return isPlayer || isCrystalSentry;
        });
    }

    findAvailableCommission(supportedTasks, avoidEntities) {
        for (const task of supportedTasks) {
            const safeWaypoints = this.getSafeWaypoints(task, avoidEntities);
            if (safeWaypoints.length > 0) return { task, waypoints: safeWaypoints };
        }
        return null;
    }

    getSafeWaypoints(task, avoidEntities) {
        if (this.avoidanceRadius <= 0) return task.waypoints;
        return task.waypoints.filter((waypoint) => {
            return !avoidEntities.some((entity) => {
                const distance = this.getDistance(entity.getX(), entity.getY(), entity.getZ(), ...waypoint);
                return distance < this.avoidanceRadius;
            });
        });
    }

    getClosestWaypoint(waypoints) {
        const playerPos = { x: Player.getX(), y: Player.getY(), z: Player.getZ() };
        return waypoints.reduce((closest, current) => {
            const closestDist = this.getDistance(playerPos.x, playerPos.y, playerPos.z, ...closest);
            const currentDist = this.getDistance(playerPos.x, playerPos.y, playerPos.z, ...current);
            return currentDist < closestDist ? current : closest;
        });
    }

    startCommission(chosenCommission, withDelay = true) {
        const { task, waypoints } = chosenCommission;
        this.currentCommission = task;
        this.travelPurpose = task.type;
        this.pathingAvoidanceBreachAt = null;

        this.message(`Starting &e${task.name}&f commission.`);

        this.currentPathWaypoints = waypoints.slice();
        this.currentPathWaypoint = this.getClosestWaypoint(waypoints);
        if (withDelay) {
            this.setState(STATES.TRAVELING, () => this.beginCommissionTravel(waypoints));
        } else {
            this.setState(STATES.TRAVELING, null, false);
            this.beginCommissionTravel(waypoints);
        }
    }

    beginCommissionTravel(waypoints) {
        this.stopWorker(MiningBot);
        this.miningWaypoint = null;
        const revision = this.stateRevision;
        const onComplete = (success) => {
            if (!this.enabled || revision !== this.stateRevision) return;
            this.onPathComplete(success);
        };
        if (this.travelMode !== 'Walk') {
            let walking = false;
            const fallback = () => {
                if (walking || !this.enabled || revision !== this.stateRevision) return;
                walking = true;
                Pathfinder.findPath(waypoints, onComplete);
            };
            const started = FastEtherwarp.findPath(waypoints, {
                silent: true,
                restoreSlot: false,
                onSuccess: () => onComplete(true),
                onFail: fallback,
            });
            if (!started) fallback();
            return;
        }
        Pathfinder.findPath(waypoints, onComplete);
    }

    handleNoAvailableSpots() {
        this.requestServerSwitch('No available spots! Finding new lobby.');
    }

    onServerRestart() {
        if (!this.claimMethodReady || this.currentState === STATES.REFUELING || Utils.area() !== 'Dwarven Mines') return false;
        this.requestServerSwitch('Server restarting.', true);
    }

    requestServerSwitch(reason, restart = false) {
        if (this.lobbySwitch || this.currentState === STATES.REFUELING) return;
        this.message(`&e${reason}`);
        this.resetState();
        Guis.closeInv();
        this.pendingLobbySwitch = null;
        this.lobbySwitch = { phase: 'TO_HUB', lastCommandAt: null };
        this.setState(STATES.SWITCHING, null, !restart);
    }

    handleServerSwitch() {
        const switching = this.lobbySwitch;
        if (!switching) return;
        const area = Utils.area();
        const now = Date.now();
        if (switching.phase === 'TO_HUB' && area === 'Hub') {
            switching.phase = 'TO_MINES';
            switching.lastCommandAt = null;
            this.setState(STATES.SWITCHING);
            return;
        }
        if (switching.phase === 'TO_MINES' && switching.lastCommandAt !== null && area === 'Dwarven Mines') {
            this.lobbyIntensity = 0;
            this.message(`&aServer switched. Lobby intensity cleared. Exit intensity: ${this.exitIntensity}/${this.exitThreshold}.`);
            this.resetState();
            this.setState(STATES.CHOOSING);
            return;
        }
        if (switching.lastCommandAt !== null && now - switching.lastCommandAt < 10000) return;
        switching.lastCommandAt = now;
        ChatLib.command(switching.phase === 'TO_HUB' ? 'hub' : 'warpforge');
    }

    handleMining() {
        if (this.commissionCompletionAt !== null) return;
        if (this.choosingMiningSpot) {
            this.handleChoosing(false);
            return;
        }
        if (Date.now() < this.nextOccupancyCheckAt) return;
        this.nextOccupancyCheckAt = Date.now() + this.randomIntervalMs(this.occupancyCheckInterval, 5, 10);
        if (!this.miningWaypoint || this.avoidanceRadius <= 0) return;
        const occupied = this.getAvoidanceEntities().some(
            (entity) => this.getDistance(entity.getX(), entity.getY(), entity.getZ(), ...this.miningWaypoint) < this.avoidanceRadius
        );
        if (!occupied) return;
        this.message('&eMining spot occupied. Choosing another spot...');
        this.setState(STATES.MINING);
        this.choosingMiningSpot = true;
    }

    handleSlayer() {
        if (!this.currentMobConfig) {
            this.stopWorker(CombatBot);
            return;
        }

        const equipment = this.isWeaponSlayerCommission() ? this.weapon : this.pickaxe;
        if (equipment && this.isFailsafeEnabled('Item Change')) {
            const item = Player.getInventory()?.getStackInSlot(equipment.slot);
            const valid = equipment === this.weapon ? toolId(item) === equipment.id : MiningUtils.isMiningTool(item);
            if (this.checkFailsafeTool(valid, `Commission weapon changed in slot ${equipment.slot + 1}.`, equipment.slot)) {
                this.stopWorker(CombatBot);
                return;
            }
        }
        if (CombatBot.isParentManaged && CombatBot.failsafeRun?.parent !== this.failsafeRun) return this.workerBusy(CombatBot);
        const mobs = CombatBot.findMob(this.currentMobConfig, this.mobWhitelist);
        if (!mobs || mobs.length === 0) {
            CombatBot.setExternalTargets([]);
            return;
        }

        CombatBot.setExternalTargets(mobs);
        if (CombatBot.failsafeRun?.parent !== this.failsafeRun) CombatBot.toggle(true, this);
    }

    handleSelling() {
        // COMPLETELY UNTESTED :)
        if (Guis.guiName() !== 'Trades') {
            expectGui(/^Trades$/i, this);
            ChatLib.command('trades');
            this.delay(10);
            return;
        }

        const soldItem = this.sellNextTrashItem();
        if (soldItem) return;

        // No more items to sell
        Guis.closeInv();
        this.restoreStateAfterSelling();
    }

    sellNextTrashItem() {
        const container = Player.getContainer();
        if (!container) return false;

        const items = container.getItems();
        if (!items || items.length <= 54) return false;

        for (let i = 54; i < items.length; i++) {
            const item = items[i];
            if (!item) continue;

            const name = ChatLib.removeFormatting(item.getName());
            const isTrash = TRASH_ITEMS.some((trash) => name.includes(trash));
            const isNotEquipment = !name.includes('Drill') && !name.includes('Pickaxe') && !name.includes('Minecart') && !name.includes('Tasty');

            if (isTrash && isNotEquipment) {
                return clickTradeSlot(i, { sellSlot: true });
            }
        }
        return false;
    }

    restoreStateAfterSelling() {
        if (this.savedState) {
            this.setState(this.savedState, this.savedState === STATES.MINING ? () => this.startMining() : null);
            this.savedState = null;
        } else {
            this.setState(STATES.CHOOSING);
        }
    }

    handleClaiming() {
        this.commissionClaimer.handle();
    }

    ensureDrillEquippedForEmissaryClaim() {
        if (!this.drill) {
            const drills = MiningUtils.getDrills();
            this.drill = drills.drill;
            this.pickaxe = this.drill;
        }

        if (!this.drill) return true;

        if (Player.getHeldItemIndex() !== this.drill.slot) {
            Guis.setItemSlot(this.drill.slot, this);
            this.delay(3);
            return false;
        }

        return true;
    }

    getAvailableEmissaryLocations() {
        return EMISSARY_LOCATIONS.slice(1);
    }

    updateCommissionsFromGui(container) {
        const newCommissions = MiningUtils.readCommissionsFromGui(container, (name) => COMMISSION_DATA.some((d) => d.names.includes(name)));

        if (newCommissions.length > 0) {
            this.commissions = newCommissions;
            this.awaitingTabUpdate = false;
            this.lastCommissionSyncSource = 'GUI';
            this.ignoreTabUpdatesUntil = Date.now() + 5000;

            const currentName = this.currentCommission?.name;
            const matching = currentName ? this.commissions.find((c) => c.name === currentName) : null;
            if (!matching || matching.progress === 1) {
                this.currentCommission = null;
            }
        }
    }

    handleWaitingGuiClose() {
        if (Client.isInGui()) {
            return;
        }

        this.refreshDrillReference();
        this.setState(STATES.CHOOSING);
    }

    refreshDrillReference() {
        const drills = MiningUtils.getDrills();
        this.drill = drills.drill;
        this.pickaxe = this.drill;

        if (this.drill) {
            const itemName = ChatLib.removeFormatting(this.drill.item.getName());
            this.isActualDrill = itemName.includes('Drill') || itemName.includes('Gauntlet');
            Guis.setItemSlot(this.drill.slot, this);
        }
    }

    delay(ticks) {
        this.pauseTicks = Math.max(0, Math.floor(finiteNumber(ticks)));
    }

    isTravelMiningPathing() {
        return this.travelMode === 'Walk' && this.currentState === STATES.TRAVELING && this.currentCommission?.type === 'MINING' && Pathfinder.isPathing();
    }

    handlePathingAvoidance() {
        if (!this.isTravelMiningPathing() || this.avoidanceRadius <= 0) {
            this.pathingAvoidanceBreachAt = null;
            return;
        }

        this.updateCurrentPathWaypointFromResult();
        if (!this.currentPathWaypoint) {
            this.pathingAvoidanceBreachAt = null;
            return;
        }

        const avoidEntities = this.getAvoidanceEntities();
        const isBreached = avoidEntities.some((entity) => {
            const distance = this.getDistance(entity.getX(), entity.getY(), entity.getZ(), ...this.currentPathWaypoint);
            return distance < this.avoidanceRadius;
        });

        if (!isBreached) {
            this.pathingAvoidanceBreachAt = null;
            return;
        }

        const now = Date.now();
        if (!this.pathingAvoidanceBreachAt) {
            this.pathingAvoidanceBreachAt = now;
            return;
        }

        if (now - this.pathingAvoidanceBreachAt < 5000) return;
        if (now - this.lastAvoidanceRepathAt < 2000) return;

        const safeWaypoints = this.getSafeWaypoints(this.currentCommission, avoidEntities).filter(
            (waypoint) => !this.isSameWaypoint(waypoint, this.currentPathWaypoint)
        );
        if (safeWaypoints.length === 0) return;

        this.currentPathWaypoints = safeWaypoints;
        this.currentPathWaypoint = this.getClosestWaypoint(safeWaypoints);
        this.pathingAvoidanceBreachAt = null;
        this.lastAvoidanceRepathAt = now;

        this.message('&eAvoidance radius breached for 5s, repathing to a different vein...');
        Pathfinder.resetPath();
        this.beginCommissionTravel(safeWaypoints);
    }

    isSameWaypoint(a, b) {
        return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    }

    getDistance(x1, y1, z1, x2, y2, z2) {
        return MathUtils.fastDistance(x1, y1, z1, x2, y2, z2);
    }

    updateCurrentPathWaypointFromResult() {
        if (!this.currentPathWaypoints || this.currentPathWaypoints.length === 0) return;

        const result = Pathfinder.getResult();
        const path = result?.path;
        if (!path || path.length === 0) return;

        const pathEnd = path[path.length - 1];
        if (!pathEnd) return;

        let bestWaypoint = this.currentPathWaypoints[0];
        let bestDistanceSq = Number.MAX_VALUE;

        this.currentPathWaypoints.forEach((waypoint) => {
            const dx = pathEnd.x - waypoint[0];
            const dy = pathEnd.y - (waypoint[1] + 1);
            const dz = pathEnd.z - waypoint[2];
            const distanceSq = dx * dx + dy * dy + dz * dz;
            if (distanceSq < bestDistanceSq) {
                bestDistanceSq = distanceSq;
                bestWaypoint = waypoint;
            }
        });

        this.currentPathWaypoint = bestWaypoint;
    }

    onPathComplete(success) {
        if (!this.enabled || this.currentState !== STATES.TRAVELING) return;
        if (!success) {
            this.onPathFail();
            return;
        }

        if (this.currentCommission?.type === 'MINING') {
            this.miningWaypoint = this.currentPathWaypoints.length
                ? this.getClosestWaypoint(this.currentPathWaypoints)
                : [Player.getX(), Player.getY(), Player.getZ()];
        }
        this.pathingAvoidanceBreachAt = null;
        this.currentPathWaypoint = null;
        this.currentPathWaypoints = [];

        if (this.travelPurpose === 'EMISSARY') {
            this.travelPurpose = null;
            this.setState(STATES.CLAIMING);
            return;
        }

        const type = this.currentCommission?.type;
        if (type === 'MINING') {
            this.setState(STATES.MINING, () => this.startMining(), false);
        } else if (type === 'SLAYER') {
            this.setState(STATES.SLAYER, () => this.startSlayer(), false);
        } else {
            this.setState(STATES.IDLE);
        }

        this.travelPurpose = null;
    }

    onPathFail() {
        if (!this.enabled) return;
        this.message(`&cFailed to find a path for &b${this.currentCommission?.name || 'Unknown'}. Retrying...`);
        this.pathingAvoidanceBreachAt = null;
        this.currentPathWaypoint = null;
        this.currentPathWaypoints = [];
        this.currentCommission = null;
        this.setState(STATES.IDLE);
    }

    workerBusy(worker) {
        this.message(`&c${worker.name} is already in use. Stopping Commission Macro.`);
        this.toggle(false);
    }

    startMining() {
        if (MiningBot.isParentManaged && MiningBot.failsafeRun?.parent !== this.failsafeRun) return this.workerBusy(MiningBot);
        if (Client.isInGui()) {
            this.message('&eWaiting for GUI to close before mining...');
            this.setState(STATES.WAITING_GUI_CLOSE);
            return;
        }

        const drills = MiningUtils.getDrills();
        this.drill = drills.drill;

        if (!this.drill) {
            if (this.isFailsafeEnabled('Item Change')) return this.emitFailsafe('Item Change', 'No mining tool available in the hotbar.');
            notificationManager.add('No drill or pickaxe found!', 'Check your hotbar.', 'ERROR', '5000');
            this.toggle(false);
            return;
        }

        const itemName = ChatLib.removeFormatting(this.drill.item.getName());
        this.isActualDrill = itemName.includes('Drill') || itemName.includes('Gauntlet');

        Guis.setItemSlot(this.drill.slot, this);

        const isTitaniumCommission = this.currentCommission.name.includes('Titanium');
        MiningBot.setPrioritizeTitanium(isTitaniumCommission);
        MiningBot.setPrioritizeGrayMithril(true);

        MiningBot.toggle(true, this);
        if (!this.enabled) return;
        this.nextOccupancyCheckAt = Date.now() + this.randomIntervalMs(this.occupancyCheckInterval, 5, 10);
    }

    startSlayer() {
        if (CombatBot.isParentManaged && CombatBot.failsafeRun?.parent !== this.failsafeRun) return this.workerBusy(CombatBot);
        const name = this.currentCommission.name;
        let mobType;

        if (this.isWeaponSlayerCommission(name)) {
            mobType = name === 'Goblin Slayer' ? 'goblin' : 'treasure';
            Guis.setItemSlot(this.weapon.slot, this);
        } else if (name === 'Glacite Walker Slayer' || name === 'Mines Slayer') {
            mobType = 'icewalker';
            Guis.setItemSlot(this.pickaxe.slot, this);
        } else {
            this.toggle(false);
            return;
        }

        this.currentMobConfig = MOB_CONFIGS[mobType];
        if (!this.currentMobConfig) {
            this.toggle(false);
            return;
        }

        CombatBot.setExternalTargets([]);
        if (CombatBot.failsafeRun?.parent !== this.failsafeRun) CombatBot.toggle(true, this);
    }

    onCommissionComplete() {
        if (this.currentState === STATES.REFUELING || this.currentState === STATES.CLAIMING || this.lobbySwitch || this.commissionCompletionAt !== null) return;

        if (this.currentState === STATES.MINING || this.currentState === STATES.SLAYER) {
            this.commissionCompletionAt = Date.now() + this.randomIntervalMs(this.transitionDelay, 1, 3);
            return;
        }
        this.finishCommission();
    }

    finishCommission(skipDelay = false) {
        FastEtherwarp.cancel(true);
        Pathfinder.resetPath();
        this.stopWorker(MiningBot);

        this.stopWorker(CombatBot);

        this.travelPurpose = null;
        this.currentPathWaypoint = null;
        this.currentPathWaypoints = [];
        this.lastCompletedCommissionName = this.currentCommission?.name || null;
        this.lastCommissionName = this.currentCommission?.name || null;
        this.awaitingTabUpdate = true;
        this.setState(STATES.CLAIMING, null, !skipDelay);
    }

    onInventoryFull() {
        if (this.commissionCompletionAt !== null) return;
        this.message('&eInventory full! Selling items...');
        this.stopWorker(MiningBot);
        this.savedState = this.currentState;
        this.setState(STATES.SELLING);
    }

    onDrillEmpty() {
        if (this.commissionCompletionAt !== null) return;
        if (!this.isActualDrill) {
            return;
        }

        const stateAfterRefueling = this.currentState === STATES.CLAIMING ? STATES.CLAIMING : STATES.IDLE;
        this.commissionClaimer.cancelNpcRotation();

        this.message('&eDrill empty! Refueling...');
        this.stopWorker(MiningBot);
        this.setState(STATES.REFUELING, () => this.beginRefueling(stateAfterRefueling));
    }

    beginRefueling(stateAfterRefueling) {
        const revision = this.stateRevision;
        this.cancelRefuel = MiningUtils.doRefueling(
            true,
            (success, missingSlot) => {
                if (!this.enabled || this.stateRevision !== revision) return;
                this.cancelRefuel = null;
                if (reportMissingRefuelTool(this, missingSlot)) return;
                if (!success) {
                    this.message('&cRefueling failed!');
                    this.toggle(false);
                    return;
                }

                this.refreshDrillReference();
                this.message('&aRefueling successful!');
                this.setState(stateAfterRefueling);
            },
            { toolSlot: this.drill?.slot }
        );
    }

    getWeaponFromSlot() {
        const slot = this.goblinWeaponSlot - 1;
        const item = Player.getInventory().getStackInSlot(slot);
        if (!item) return null;

        const name = ChatLib.removeFormatting(item.getName());
        return name.includes('Mithril') || name.includes('Titanium') || name === '' ? null : { slot, name, id: toolId(item) };
    }

    commissionsEqual(a, b) {
        if (a === b) return true;
        if (!Array.isArray(a) || !Array.isArray(b)) return false;
        return (
            a.length === b.length &&
            a.every((left, i) => {
                const right = b[i];
                if (!left || !right) return false;
                return left.name === right.name && left.progress === right.progress;
            })
        );
    }

    updateCommissionsIfChanged(newCommissions) {
        if (this.commissionsEqual(this.commissions, newCommissions)) return;

        const now = Date.now();
        if (this.ignoreTabUpdatesUntil && now < this.ignoreTabUpdatesUntil && this.lastCommissionSyncSource === 'GUI') {
            return;
        }

        if (this.ignoreTabUpdatesUntil && now < this.ignoreTabUpdatesUntil && this.lastCompletedCommissionName) {
            const staleCompleted = newCommissions.find((c) => c.name === this.lastCompletedCommissionName && c.progress === 1);
            if (staleCompleted) return;
            this.ignoreTabUpdatesUntil = 0;
        } else if (this.ignoreTabUpdatesUntil && now >= this.ignoreTabUpdatesUntil) {
            this.ignoreTabUpdatesUntil = 0;
        }

        this.commissions = newCommissions;
        this.lastCommissionSyncSource = 'TAB';

        if (this.awaitingTabUpdate) {
            const stillCompleted = this.commissions.some((c) => {
                if (c.progress !== 1) return false;
                return COMMISSION_DATA.some((d) => d.names.includes(c.name));
            });

            if (!stillCompleted) {
                this.awaitingTabUpdate = false;
            } else if (this.lastCompletedCommissionName) {
                const sameNameComm = this.commissions.find((c) => c.name === this.lastCompletedCommissionName);
                if (!sameNameComm || sameNameComm.progress < 1) {
                    this.awaitingTabUpdate = false;
                }
            }
        }
    }
}

new CommissionMacro();

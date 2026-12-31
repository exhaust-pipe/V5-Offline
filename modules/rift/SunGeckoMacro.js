import { OverlayManager } from '../../gui/OverlayUtils';
import { CombatBot } from '../combat/CombatBot';
import { getModuleActiveHours } from '../../utils/MacroState';
import { fastDistance, formatRoundedNumber } from '../../utils/Math';
import { ModuleBase } from '../../utils/ModuleBase';
import Pathfinder from '../../utils/pathfinder/PathFinder';
import { clickSlot, closeInventory, openMenu, sendCommand, setItemSlot, useItem } from '../../utils/player/Actions';
import { findItemInHotbar, getGuiName } from '../../utils/player/Inventory';
import { setKeysForStraightLineCoords } from '../../utils/player/Movement';
import { Rotations } from '../../utils/player/Rotations';
import { regrab, ungrab } from '../../utils/Ungrab';
import { isLoadedEntity } from '../../utils/Utils';

// this module was completely ai coded
// good luck anyone trying to maintain it in the future
// it consists of entirely random magic numbers that somehow make a functioning macro (tbh thats the same as all v5 macros)

const States = {
    WAITING: 0,
    DETERMIN: 4,
    COMBAT: 5,
};

const Points = [
    { name: 'Rift Spawn', x: -45, y: 121, z: 69 },
    { name: 'Rift Spawn Exit', x: -45, y: 110, z: 69 },
    { name: 'Eye Teleporter', x: -50, y: 104, z: 71 },
    { name: 'Mountain Top', x: 48, y: 168, z: 38 },
    { name: 'Boss Path', x: 39, y: 86, z: 4 },
    { name: 'Boss Enter', x: 38, y: 88, z: 23 },
    { name: 'Boss Combat', x: -188, y: 17, z: 181.7 },
    { name: 'Hub Tower', x: 44, y: 118, z: 93 },
];

const EYE_TELEPORTER = {
    name: 'Zombie',
    x: -50,
    y: 104,
    z: 71,
    menuItem: 'The 7th Sin',
};

const ORUO = {
    name: 'Oruo The Almighty',
    x: 38.5,
    y: 89.02,
    z: 18.5,
    menuItem: 'Enter...',
};

const BOSS_PATH_WAYPOINT = {
    x: 39,
    y: 86,
    z: 4,
};

const HUB_TOWER_WAYPOINT = {
    x: 44,
    y: 118,
    z: 97,
};

const RIFT_SPAWN_LADDER_WAYPOINT = {
    x: -43.5,
    y: 121,
    z: 72.5,
};

const RIFT_SPAWN_LADDER_AIM_POINT = {
    x: RIFT_SPAWN_LADDER_WAYPOINT.x,
    y: RIFT_SPAWN_LADDER_WAYPOINT.y + 1,
    z: RIFT_SPAWN_LADDER_WAYPOINT.z,
};

const RIFT_SPAWN_EXIT_WAYPOINT = {
    x: -45,
    y: 110,
    z: 69,
};

const SUN_GECKO_TARGET_CONFIG = {
    names: ['Sun Gecko'],
    checkVisibility: false,
    boundaryCheck: () => true,
};

const SUN_GECKO_COMBAT_ORIGIN = {
    x: -188,
    y: 17,
    z: 181.7,
};

class SunGecko extends ModuleBase {
    constructor() {
        super({
            name: 'SunGecko',
            subcategory: 'Rift',
            description: 'Automatically does the rift sun gecko',
            tooltip: 'Automatically does the rift sun gecko',
            isMacro: true,
        });
        this.bindToggleKey();
        this.state = States.WAITING;
        this.stateScheduleToken = 0;
        this.pathRequestActive = false;
        this.rotationToken = 0;
        this.actionCooldownUntil = 0;
        this.terracottaClickCooldownUntil = 0;
        this.minimumRiftTime = 300;

        this.addSlider('Minimum Rift Time (s)', 240, 600, 300, (seconds) => {
            this.minimumRiftTime = seconds;
        });

        this.createOverlay(
            [
                {
                    title: 'Status',
                    data: {
                        State: () => this.getStateName(),
                        Kills: () => formatRoundedNumber(OverlayManager.getTrackedValue(this.oid, 'kills', 0)),
                        'Kills/hr': () => this.formatHourlyRate(OverlayManager.getTrackedValue(this.oid, 'kills', 0)),
                        Essence: () => formatRoundedNumber(OverlayManager.getTrackedValue(this.oid, 'essence', 0)),
                        'Essence/hr': () => this.formatHourlyRate(OverlayManager.getTrackedValue(this.oid, 'essence', 0)),
                    },
                },
            ],
            {
                sessionTrackedValues: {
                    kills: 0,
                    essence: 0,
                },
            }
        );

        this.on('tick', () => {
            if (!Player.getPlayer()) return;
            switch (this.state) {
                case States.WAITING:
                    break;
                case States.DETERMIN:
                    this.handleDetermin();
                    break;
                case States.COMBAT:
                    this.handleCombat();
                    break;
            }
        });

        this.on('chat', (event) => this.handleChatTracker(event));
        this.on('worldUnload', () => this.stopActions());
        this.on('worldLoad', () => {
            const delay = Math.ceil((this.actionCooldownUntil - Date.now()) / 50);
            if (delay > 0) this.scheduleState(States.DETERMIN, delay);
            else this.setState(States.DETERMIN);
        });
    }

    handleChatTracker(event) {
        const message = event?.message?.getUnformattedText?.() ?? event?.message?.getString?.() ?? '';
        if (!message) return;

        if (message.includes('SUN GECKO DOWN!')) {
            OverlayManager.incrementTrackedValue(this.oid, 'kills');
        }

        const essenceMatch = message.match(/\+([\d,]+)\s+Sun Gecko Essence/i);
        if (!essenceMatch) return;

        const essenceAmount = Number(essenceMatch[1].replace(/,/g, ''));
        if (!Number.isFinite(essenceAmount) || essenceAmount <= 0) return;

        OverlayManager.incrementTrackedValue(this.oid, 'essence', essenceAmount);
    }

    countNearbyBlocks() {
        const player = Player.getPlayer();
        if (!player) return 0;

        const baseX = Math.floor(player.getX());
        const baseY = Math.floor(player.getY());
        const baseZ = Math.floor(player.getZ());
        const radius = 5;

        return World.getBlocksInBox(baseX - radius, baseY - radius, baseZ - radius, baseX + radius, baseY + radius, baseZ + radius, [
            new BlockType('minecraft:red_terracotta'),
        ]).length;
    }

    scheduleState(nextState, delay = 1) {
        this.setState(States.WAITING);
        const token = this.stateScheduleToken;
        this.scheduleTask(delay, () => {
            if (token === this.stateScheduleToken) this.setState(nextState);
        });
    }

    buildPathGoals(x, y, z) {
        const goalX = Math.floor(x);
        const goalY = Math.floor(y);
        const goalZ = Math.floor(z);

        return [
            [goalX, goalY - 1, goalZ],
            [goalX, goalY, goalZ],
            [goalX, goalY + 1, goalZ],
        ];
    }

    startPathfind(goals) {
        if (this.pathRequestActive || Pathfinder.isPathing()) return;

        this.pathRequestActive = true;
        this.setState(States.WAITING);
        const token = this.stateScheduleToken;
        Pathfinder.resetPath();
        Pathfinder.findPath(
            goals,
            this.guardCallback(() => {
                if (!this.pathRequestActive || token !== this.stateScheduleToken) return;
                this.pathRequestActive = false;
                this.scheduleState(States.DETERMIN, 5);
            })
        );
    }

    clickMenuItem(itemName, nextDelay = 10, nextState = States.DETERMIN) {
        const container = Player.getContainer();
        if (!container) return false;

        for (let i = 0; i < container.getSize(); i++) {
            const item = container.getStackInSlot(i);
            if (!item) continue;

            const name = ChatLib.removeFormatting(String(item.getName())).trim();
            if (!name.includes(itemName)) continue;

            if (!clickSlot(i)) return false;
            this.actionCooldownUntil = Date.now() + nextDelay * 50;
            this.scheduleState(nextState, nextDelay);
            return true;
        }

        return false;
    }

    findNearbyEntity(name, x, y, z, maxDistance = 6) {
        let closestEntity = null;
        let closestDistance = maxDistance;

        for (const entity of World.getAllEntities()) {
            if (ChatLib.removeFormatting(String(entity.getName?.() || '')).trim() !== name) continue;

            const distance = fastDistance(entity.getX(), entity.getY(), entity.getZ(), x, y, z);
            if (distance >= closestDistance || !isLoadedEntity(entity)) continue;

            closestDistance = distance;
            closestEntity = entity;
        }

        return closestEntity;
    }

    rotateAndInteract(target, clickType, nextDelay = 10) {
        if (Rotations.active || Date.now() < this.actionCooldownUntil) return;

        const world = World.getWorld();
        if (!world) return;
        const entity = this.findNearbyEntity(target.name, target.x, target.y, target.z);
        const aimPoint = entity ? Rotations.getAimPoint(entity) : { x: target.x, y: target.y + 1.0, z: target.z };
        if (!aimPoint || !Rotations.lookAtVector(aimPoint)) return;

        const token = ++this.rotationToken;

        Rotations.onComplete(() => {
            if (!this.enabled || this.state !== States.DETERMIN) return;
            if (this.rotationToken !== token || Client.isInGui() || World.getWorld() !== world || (entity && !isLoadedEntity(entity))) return;

            const menu = target === EYE_TELEPORTER ? /\bEye Teleporter\b/i : /\b(?:Oruo|Sun Gecko)\b/i;
            if (clickType === 'left') openMenu(this, menu, () => Client.leftClick());
            else useItem(this, menu);

            this.actionCooldownUntil = Date.now() + nextDelay * 50;
            this.scheduleState(States.DETERMIN, nextDelay);
        });
    }

    handleDetermin() {
        let closestPoint = null;
        let closestDistance = Infinity;

        for (const point of Points) {
            const distance = fastDistance(Player.getX(), Player.getY(), Player.getZ(), point.x, point.y, point.z);

            if (distance < closestDistance) {
                closestDistance = distance;
                closestPoint = point.name;
            }
        }

        if (closestPoint == 'Rift Spawn') {
            this.handleRiftSpawn();
        } else if (closestPoint == 'Rift Spawn Exit') {
            this.handleRiftSpawnExit();
        } else if (closestPoint == 'Eye Teleporter') {
            if (getGuiName() !== null) {
                this.clickMenuItem(EYE_TELEPORTER.menuItem);
                return;
            }

            this.rotateAndInteract(EYE_TELEPORTER, 'left');
        } else if (closestPoint == 'Mountain Top') {
            this.startPathfind(this.buildPathGoals(BOSS_PATH_WAYPOINT.x, BOSS_PATH_WAYPOINT.y, BOSS_PATH_WAYPOINT.z));
        } else if (closestPoint == 'Boss Path') {
            this.startPathfind(this.buildPathGoals(38, 88, 19));
        } else if (closestPoint == 'Boss Enter') {
            if (Player.getXPLevel() < this.minimumRiftTime) {
                if (Date.now() < this.actionCooldownUntil) return;
                return this.warpToWizard();
            }

            if (getGuiName() !== null) {
                this.clickMenuItem(ORUO.menuItem);
                return;
            }

            this.rotateAndInteract(ORUO, 'right');
        } else if (closestPoint == 'Boss Combat') {
            this.setState(States.COMBAT);
            Client.setKey('w', true);
        } else if (closestPoint == 'Hub Tower') {
            this.startPathfind(this.buildPathGoals(HUB_TOWER_WAYPOINT.x, HUB_TOWER_WAYPOINT.y, HUB_TOWER_WAYPOINT.z));
        }
    }

    onServerRestart() {
        this.stopActions();
        if (Client.isInGui()) closeInventory();
        this.warpToWizard();
    }

    warpToWizard() {
        sendCommand('warp wizard');
        this.actionCooldownUntil = Date.now() + 40 * 50;
        this.scheduleState(States.DETERMIN, 40);
    }

    handleRiftSpawn() {
        if (Player.getY() < 112) {
            this.handleRiftSpawnExit();
            return;
        }

        if (Pathfinder.isPathing()) Pathfinder.resetPath();
        this.pathRequestActive = false;

        const distanceToLadder = fastDistance(Player.getX(), 0, Player.getZ(), RIFT_SPAWN_LADDER_WAYPOINT.x, 0, RIFT_SPAWN_LADDER_WAYPOINT.z);

        if (distanceToLadder > 0.25) {
            Client.setKey('shift', true);
            Client.setKey('sprint', false);
            Rotations.lookAtVector(RIFT_SPAWN_LADDER_AIM_POINT);
            setKeysForStraightLineCoords(RIFT_SPAWN_LADDER_WAYPOINT.x, RIFT_SPAWN_LADDER_WAYPOINT.y, RIFT_SPAWN_LADDER_WAYPOINT.z, false, true);
            return;
        }

        Client.stopMovement();
        Client.setKey('shift', false);
        Client.setKey('sprint', false);
        if (Rotations.active) Rotations.stop();
    }

    handleRiftSpawnExit() {
        if (Pathfinder.isPathing()) Pathfinder.resetPath();
        this.pathRequestActive = false;
        if (Rotations.active) Rotations.stop();

        const distanceToExit = Math.hypot(
            Player.getX() - RIFT_SPAWN_EXIT_WAYPOINT.x,
            Player.getY() - RIFT_SPAWN_EXIT_WAYPOINT.y,
            Player.getZ() - RIFT_SPAWN_EXIT_WAYPOINT.z
        );

        if (distanceToExit > 1) {
            Client.setKey('shift', false);
            Client.setKey('sprint', false);
            setKeysForStraightLineCoords(RIFT_SPAWN_EXIT_WAYPOINT.x, RIFT_SPAWN_EXIT_WAYPOINT.y, RIFT_SPAWN_EXIT_WAYPOINT.z, false, true);
            return;
        }

        Client.unpressKeys();
        this.startPathfind(this.buildPathGoals(EYE_TELEPORTER.x, EYE_TELEPORTER.y, EYE_TELEPORTER.z));
    }

    handleCombat() {
        const distanceFromBoss = Math.hypot(
            Player.getX() - SUN_GECKO_COMBAT_ORIGIN.x,
            Player.getY() - SUN_GECKO_COMBAT_ORIGIN.y,
            Player.getZ() - SUN_GECKO_COMBAT_ORIGIN.z
        );

        if (distanceFromBoss > 100) {
            if (CombatBot.failsafeRun?.parent?.module === this) CombatBot.toggle(false, true);
            this.setState(States.DETERMIN);
            return;
        }

        const nearbyTerracotta = this.countNearbyBlocks();
        if (nearbyTerracotta > 10 && Date.now() >= this.terracottaClickCooldownUntil) {
            useItem();
            this.terracottaClickCooldownUntil = Date.now() + 5000;
        }

        const mobs = CombatBot.findMob(SUN_GECKO_TARGET_CONFIG);
        CombatBot.setExternalTargets(mobs);

        if (!CombatBot.enabled) {
            const holyIceSlot = findItemInHotbar('Holy Ice');
            if (holyIceSlot !== -1) {
                setItemSlot(holyIceSlot, this);
            }
            CombatBot.toggle(true, this);
        }
    }

    getStateName() {
        switch (this.state) {
            case States.WAITING:
                return 'Waiting';
            case States.DETERMIN:
                return 'Determining next step';
            case States.COMBAT:
                return 'Combat';
            default:
                return 'Unknown';
        }
    }

    formatHourlyRate(total) {
        const hours = this.getActiveHours();
        if (hours <= 0) return '0';
        return formatRoundedNumber(total / hours);
    }

    getActiveHours() {
        return getModuleActiveHours(this.name);
    }

    setState(newState) {
        this.stateScheduleToken++;
        this.state = newState;
    }

    onEnable() {
        this.pathRequestActive = false;
        this.rotationToken++;
        this.actionCooldownUntil = 0;
        this.terracottaClickCooldownUntil = 0;
        this.setState(States.DETERMIN);
        ungrab();
        this.message('&aEnabled');
    }

    stopActions() {
        this.pathRequestActive = false;
        this.rotationToken++;
        Client.unpressKeys();
        Pathfinder.resetPath();
        Rotations.stop();
        this.terracottaClickCooldownUntil = 0;
        if (CombatBot.failsafeRun?.parent?.module === this) CombatBot.toggle(false, true);
        this.setState(States.WAITING);
    }

    isExpectedTeleport(details) {
        const { fromX, fromY, fromZ, toX, toY, toZ } = details;
        const near = (point) => fastDistance(fromX, fromY, fromZ, point.x, point.y, point.z) <= 8;
        const arrivedAt = (name) => Points.some((point) => point.name === name && fastDistance(toX, toY, toZ, point.x, point.y, point.z) <= 8);
        if (near(EYE_TELEPORTER) && arrivedAt('Mountain Top')) return true;
        if (near(ORUO) && arrivedAt('Boss Combat')) return true;
        if (this.state === States.COMBAT && arrivedAt('Boss Enter')) return true;
        return arrivedAt('Rift Spawn') || arrivedAt('Hub Tower');
    }

    onFailsafeTrigger(event) {
        if (!this.enabled || event.scope !== 'global' || event.infoOnly) return;
        const { type, intensity, details } = event;
        if ((type === 'Repeated Death' && details.count >= 3) || (type === 'TP' && intensity >= 50)) return this.stopForFailsafe(event.reason, type);
        if (this.state === States.COMBAT) {
            if (type !== 'Slot Change') return;
            const slot = findItemInHotbar('Holy Ice');
            if (slot !== -1 && details.toSlot !== slot + 1 && Player.getHeldItemIndex() !== slot) this.stopForFailsafe(event.reason, type);
            return;
        }
        if (this.pathRequestActive && (type === 'Rotation' || type === 'Velocity') && intensity >= 50) this.stopForFailsafe(event.reason, type);
    }

    onDisable() {
        this.stopActions();
        regrab();
        this.message('&cDisabled');
    }
}

new SunGecko();

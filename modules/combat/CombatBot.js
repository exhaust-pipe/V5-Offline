import { useItem } from '../../utils/player/Actions';
import { ArmorStandEntity, CreeperEntity, EndermanEntity, MobEntity, PlayerEntity, TextDisplay, Vec3d, ZombieEntity } from '../../utils/Constants';
import { MathUtils } from '../../utils/Math';
import { isDirectExit } from '../../utils/MacroIntensity';
import { ModuleBase } from '../../utils/ModuleBase';
import { swingMainHand } from '../../utils/Packets';
import Pathfinder from '../../utils/pathfinder/PathFinder';
import { Aote } from '../../utils/pathfinder/PathWalker/PathAote';
import { Rotations as PathRotations } from '../../utils/pathfinder/PathWalker/PathRotations';
import { getItemStat } from '../../utils/player/Inventory';
import { Movement } from '../../utils/player/Movement';
import { Rotations } from '../../utils/player/Rotations';
import { getMeleeAngles, Raytrace } from '../../utils/Raytrace';
import { findWalkExit, stride, upcomingPathNodes, WALK } from '../../utils/slayer/SlayerMovement';
import { SlayerTerrain } from '../../utils/slayer/SlayerTerrain';
import { isLoadedEntity, sameEntityInstance } from '../../utils/Utils';

const STATES = {
    IDLE: 'IDLE',
    ROAMING: 'ROAMING',
    PATHING: 'PATHING',
    BLOCKED: 'BLOCKED',
    FIGHTING: 'FIGHTING',
};

const parseNames = (value) => [
    ...new Set(
        String(value)
            .split(',')
            .map((name) => name.trim().toLowerCase())
            .filter(Boolean)
    ),
];

const BLACKHOLE_TEXTURES = new Set([
    'ewogICJ0aW1lc3RhbXAiIDogMTczNjE4NDg2Nzc3MywKICAicHJvZmlsZUlkIiA6ICJjNmViMzdjNmE4YjM0MDI3OGJjN2FmZGE3ZjMxOWJmMyIsCiAgInByb2ZpbGVOYW1lIiA6ICJFbFJleUNhbGFiYXphbCIsCiAgInNpZ25hdHVyZVJlcXVpcmVkIiA6IHRydWUsCiAgInRleHR1cmVzIiA6IHsKICAgICJTS0lOIiA6IHsKICAgICAgInVybCIgOiAiaHR0cDovL3RleHR1cmVzLm1pbmVjcmFmdC5uZXQvdGV4dHVyZS81NWI3MGYwOTRlMDE2Nzk1MDhkZDViY2EzOTY0MGVkOWVjNWM2YzY3OTJmYmQ4ZjU3YzAzYjNhMTJmOWMwYTkyIiwKICAgICAgIm1ldGFkYXRhIiA6IHsKICAgICAgICAibW9kZWwiIDogInNsaW0iCiAgICAgIH0KICAgIH0KICB9Cn0=',
    'ewogICJ0aW1lc3RhbXAiIDogMTczNjE4NDg1MjkxMCwKICAicHJvZmlsZUlkIiA6ICI5OWY1MzhjMDhlN2E0NTg3YmU4MGJjNGVmNzU0ZmQyMSIsCiAgInByb2ZpbGVOYW1lIiA6ICJTb2xvV1MyIiwKICAic2lnbmF0dXJlUmVxdWlyZWQiIDogdHJ1ZSwKICAidGV4dHVyZXMiIDogewogICAgIlNLSU4iIDogewogICAgICAidXJsIiA6ICJodHRwOi8vdGV4dHVyZXMubWluZWNyYWZ0Lm5ldC90ZXh0dXJlL2Q2MWI4N2YxYTEwNDBhOGI5MjJjYTUxYmU5YzBiYzZkNmZjNzFiYTVkNzQ1YzZiZjY1OWNiZDBkOWE5Y2Y0ZmMiLAogICAgICAibWV0YWRhdGEiIDogewogICAgICAgICJtb2RlbCIgOiAic2xpbSIKICAgICAgfQogICAgfQogIH0KfQ==',
    'ewogICJ0aW1lc3RhbXAiIDogMTczNjE5OTQ3NjI5MiwKICAicHJvZmlsZUlkIiA6ICI0YWY1YmQ3NTdmZDE0MWEwOTczYmUxNTFkZWRjNmM5ZiIsCiAgInByb2ZpbGVOYW1lIiA6ICJjcmFzaGludG95b3VybW9tIiwKICAic2lnbmF0dXJlUmVxdWlyZWQiIDogdHJ1ZSwKICAidGV4dHVyZXMiIDogewogICAgIlNLSU4iIDogewogICAgICAidXJsIiA6ICJodHRwOi8vdGV4dHVyZXMubWluZWNyYWZ0Lm5ldC90ZXh0dXJlLzhkMzQ1NmUyZDkwZjQxMmM1NzA5MjViNTI4YmI1YTNlNGUxZTZhM2YyNGVmODIwYTZiMWNlNDJhYzhlMDA2MDIiLAogICAgICAibWV0YWRhdGEiIDogewogICAgICAgICJtb2RlbCIgOiAic2xpbSIKICAgICAgfQogICAgfQogIH0KfQ==',
    'ewogICJ0aW1lc3RhbXAiIDogMTczNjE5OTcxODMwNSwKICAicHJvZmlsZUlkIiA6ICI4NzczZWRiODZmYWQ0MTczOGFiYWJhNTUxMWM3MDcwZSIsCiAgInByb2ZpbGVOYW1lIiA6ICJjb3NtaWNwb3RhdG9lcyIsCiAgInNpZ25hdHVyZVJlcXVpcmVkIiA6IHRydWUsCiAgInRleHR1cmVzIiA6IHsKICAgICJTS0lOIiA6IHsKICAgICAgInVybCIgOiAiaHR0cDovL3RleHR1cmVzLm1pbmVjcmFmdC5uZXQvdGV4dHVyZS9mNDM4YzZiYzUwMTk4NWNiYTA3OTZkODE3OTcxZTY4Njc5M2JlMDhiZTQyYjUzODVkN2QwYjkzZDg4MTUyMDE5IiwKICAgICAgIm1ldGFkYXRhIiA6IHsKICAgICAgICAibW9kZWwiIDogInNsaW0iCiAgICAgIH0KICAgIH0KICB9Cn0=',
    'ewogICJ0aW1lc3RhbXAiIDogMTczNjE5OTY5MzM4NCwKICAicHJvZmlsZUlkIiA6ICIzZmM3ZmRmOTM5NjM0YzQxOTExOTliYTNmN2NjM2ZlZCIsCiAgInByb2ZpbGVOYW1lIiA6ICJZZWxlaGEiLAogICJzaWduYXR1cmVSZXF1aXJlZCIgOiB0cnVlLAogICJ0ZXh0dXJlcyIgOiB7CiAgICAiU0tJTiIgOiB7CiAgICAgICJ1cmwiIDogImh0dHA6Ly90ZXh0dXJlcy5taW5lY3JhZnQubmV0L3RleHR1cmUvMTI5MDc4MTM3ZWEwOTcxOTQ0YzM3NzQxODY3MTcyNjE2NmI3NTFiZDgzOTVlNDcxNDYwMTk1MjJjNzU3ODIyOSIsCiAgICAgICJtZXRhZGF0YSIgOiB7CiAgICAgICAgIm1vZGVsIiA6ICJzbGltIgogICAgICB9CiAgICB9CiAgfQp9',
    'ewogICJ0aW1lc3RhbXAiIDogMTczNjE5OTc0NTg5NCwKICAicHJvZmlsZUlkIiA6ICJmYjZkM2E5Zjk3MWY0ZTdlYmQ0MjE2Yjk0MjE5NDA3NCIsCiAgInByb2ZpbGVOYW1lIiA6ICJtYXJjaXhkZCIsCiAgInNpZ25hdHVyZVJlcXVpcmVkIiA6IHRydWUsCiAgInRleHR1cmVzIiA6IHsKICAgICJTS0lOIiA6IHsKICAgICAgInVybCIgOiAiaHR0cDovL3RleHR1cmVzLm1pbmVjcmFmdC5uZXQvdGV4dHVyZS9jYjgzMmZjOTdkMzhjY2NhOGJkMTE4YmZiZGEyZmE1N2M1MjA4ZTFmYmJkNmI4ZWE0MjhmNzBjN2NhMTY1NmY0IiwKICAgICAgIm1ldGFkYXRhIiA6IHsKICAgICAgICAibW9kZWwiIDogInNsaW0iCiAgICAgIH0KICAgIH0KICB9Cn0=',
]);

// Rhino can dereference null even with optional chaining in an if condition.
const EMPTY_TARGET_OPTIONS = Object.freeze({});
const ATTACK_REACH = 4;
const BASE_SWING_RANGE = 3;
const MAX_SWING_RANGE = 15;
const FOLLOW_MARGIN = 0.2;
const PRE_SWING_RANGE = 6;
const NAMETAG_MOB_RANGE = 1;
const PATH_HANDOFF_DISTANCE = 6;
const EARLY_HANDOFF_DISTANCE = 8;
const REPATH_DISTANCE = 7;
const REPATH_DELAY_MS = 1200;
const PATH_FAILURE_BLACKLIST_MS = [5000, 20000, 60000];
const PURSUIT_STALL_TIMEOUT_MS = 10000;
const PURSUIT_PROGRESS_DISTANCE = 1;
const JUMP_TARGET_GRACE_MS = 1500;
const VISIBILITY_GRACE_MS = 750;
const SLAYER_RESELECT_MS = 250;
const SLAYER_SWITCH_MARGIN = 4;
const SLAYER_PATH_MARGIN = 3;
const ROAM_MEMORY_MS = 300000;
const ROAM_PATH_TIMEOUT_MS = 15000;

const BLACKHOLE_AVOID_RADIUS = 8.5;
const BLACKHOLE_SCAN_INTERVAL = 10;
const BLACKHOLE_SCAN_RADIUS = 30;
const BLACKHOLE_SCAN_Y_RANGE = 20;
const BLACKHOLE_MEMORY_MS = 60000;
const BLACKHOLE_MERGE_RADIUS = 2.5;

const COMBAT_PRESETS = {
    Graveyard: {
        entityClass: ZombieEntity,
        checkVisibility: false,
        boundaryCheck: (x, y) => y >= 60 && y <= 100 && x <= -72,
    },
    Endermen: {
        entityClass: EndermanEntity,
        checkVisibility: true,
    },
    Ghost: {
        entityClass: CreeperEntity,
        entityCheck: (entity) => entity.isPowered(),
        allowInvisible: true,
    },
    Goblins: {
        names: ['Goblin', 'Weakling', 'Knifethrower', 'Fireslinger'],
        checkVisibility: true,
        boundaryCheck: (x, y, z) => y > 127 && !(z > 153 && x < -157) && !(z < 148 && x > -77),
    },
    'Ice Walkers': {
        names: ['Ice Walker', 'Glacite Walker'],
        checkVisibility: true,
        boundaryCheck: (x, y, z) => y >= 127 && y <= 145 && z <= 180 && z >= 130 && x <= 80,
    },
};

function createMobExclusionCheck(whitelist) {
    if (!whitelist) return null;
    if (!(whitelist instanceof Set || whitelist instanceof Map)) return (uuid) => whitelist.has(uuid);
    if (!whitelist.size) return null;

    // Rhino can wrap the same Java UUID differently on each read. Compare JS collection keys by value.
    const ids = new Set();
    for (const id of whitelist.keys()) {
        if (id != null) ids.add(String(id).toLowerCase());
    }
    return (uuid) => ids.has(String(uuid));
}

class Combat extends ModuleBase {
    constructor() {
        super({
            name: 'Combat Bot',
            subcategory: 'Combat',
            description: 'Automatically hunts entities matching configured names.',
            tooltip: 'Enter one or more entity names, then toggle with the module keybind.',
            theme: '#c74d4d',
            isMacro: true,
        });

        this.bindToggleKey('Toggle Combat Bot');

        this.clearExternalTargets();
        this.enabledPresets = new Set(['Graveyard']);
        this.targetNames = [];
        this.targetNameBlacklist = [];
        this.targets = [];
        this.target = null;
        this.trackedTarget = null;
        this.meleeAim = { reach: 0, point: null };
        this.pursuitProgress = null;
        this.terrain = new SlayerTerrain((point) => this.isRoamPositionSafe(point) && !this.crossesAvoidPoint(point));
        this.mobExit = null;
        this.nextExitSearch = 0;
        this.state = STATES.IDLE;

        this.pathToken = 0;
        this.pathStartedAt = 0;
        this.pathTargetPosition = null;
        this.blockedApproach = false;
        this.nextAttackAt = 0;
        this.nextTravelBurstAt = 0;
        this.travelClicksRemaining = 0;
        this.spawnLocations = [];
        this.roamOrigin = null;
        this.nextRoamAt = 0;

        this.blacklistedTargets = new Map();
        this.targetFailureCounts = new Map();
        this.visibleUntil = new Map();
        this.activeBlackholes = [];
        this.scanTicker = 0;

        this.swingRange = null;
        this.pathfindingThreshold = 15;
        this.attackCPS = 10;
        this.rightClickChance = 0;
        this.targetLockJitter = 5;
        this.pathPitchJitter = 3;
        this.travelClickInterval = 4;
        this.overrideRotationSpeed = false;
        this.combatRotationSpeed = 400;

        this.addSlider(
            'Pathfinding Threshold',
            5,
            30,
            15,
            (value) => {
                this.pathfindingThreshold = value;
            },
            'Distance to switch from direct pursuit to pathfinding'
        );

        this.addSlider(
            'Attack CPS',
            5,
            15,
            10,
            (value) => {
                this.attackCPS = value;
            },
            'Average attacks per second'
        );

        this.addSlider(
            'Right Click Chance (%)',
            0,
            100,
            0,
            (value) => (this.rightClickChance = value),
            'Right-click chance for attacks and travel clicks. Early swings while turning never use an item.'
        );

        this.addSlider(
            'Target Lock Jitter',
            0,
            20,
            5,
            (value) => {
                this.targetLockJitter = value;
                this.refreshTargetRotation();
            },
            'Maximum random yaw and pitch offset in degrees. In melee, offsets are limited to the target hitbox. 0 disables jitter.'
        );

        this.addSlider(
            'Path Pitch Jitter',
            0,
            15,
            3,
            (value) => (this.pathPitchJitter = value),
            'Maximum extra vertical look movement in degrees while pathfinding. 0 disables it.'
        );

        this.addSlider(
            'Travel Click Interval',
            2,
            15,
            4,
            (value) => {
                this.travelClickInterval = value;
                this.resetTravelClicks();
            },
            'Average seconds between click bursts while approaching a mob. Each burst averages Attack CPS clicks.'
        );

        let rotationSpeedSlider;
        this.addToggle(
            'Override Rotation Speed',
            (value) => {
                this.overrideRotationSpeed = !!value;
                rotationSpeedSlider.visible = this.overrideRotationSpeed;
                this.refreshTargetRotation();
            },
            'Use a Combat Bot-specific rotation speed instead of the global setting.'
        );
        rotationSpeedSlider = this.addSlider(
            'Combat Rotation Speed',
            30,
            60,
            40,
            (value) => {
                this.combatRotationSpeed = value * 10;
                if (this.overrideRotationSpeed) this.refreshTargetRotation();
            },
            'Degrees per second.'
        );
        rotationSpeedSlider.visible = false;

        this.addMultiToggle(
            'Target Presets',
            Object.keys(COMBAT_PRESETS),
            false,
            (selected) => {
                this.enabledPresets.clear();
                selected.forEach((item) => {
                    if (item.enabled && COMBAT_PRESETS[item.name]) this.enabledPresets.add(item.name);
                });
            },
            'Select built-in mob types to target when running standalone.',
            'Graveyard'
        );

        this.addTextInput(
            'Target Names',
            '',
            (value) => (this.targetNames = parseNames(value)),
            'Case-insensitive nametag text separated by commas. Matches partial names and links armor stands to mob hitboxes within 1 block.'
        );

        this.addTextInput(
            'Target Name Blacklist',
            '',
            (value) => (this.targetNameBlacklist = parseNames(value)),
            'Case-insensitive entity names to exclude, separated by commas.'
        );

        this.createOverlay([
            {
                title: 'Status',
                data: {
                    State: () => this.state,
                    Target: () => this.getTargetDisplayName(this.target),
                    'Targets Found': () => this.targets.length,
                    'Known Blackholes': () => this.activeBlackholes.length,
                },
            },
        ]);

        this.on('postRenderWorld', () => this.renderTargets());
        this.on('tick', () => this.onTick());
        this.on('worldUnload', () => this.resetCombat());
    }

    onFailsafeTrigger(event) {
        if (!this.enabled || this.isParentManaged || event.infoOnly) return;
        const { type, reason, details } = event;
        const stop =
            event.scope === 'global'
                ? isDirectExit(event) || type === 'TP' || type === 'Rotation' || (type === 'Repeated Death' && details.count >= 3)
                : type === 'GUI Open' && details.timedOut;
        if (stop) this.stopForFailsafe(reason, type);
    }

    onTick() {
        if (!this.enabled) return;
        const player = Player.getPlayer();
        if (!player || !World.getWorld()) {
            this.pauseMovement();
            this.spawnLocations = [];
            this.roamOrigin = null;
            return;
        }
        if (player.onGround()) this.lastGroundedAt = Date.now();
        const paused = !Client.isInChat() && Client.isInGui();
        this.checkUnexpectedGui(!this.isParentManaged && paused);
        if (!this.enabled) return;
        if (paused) {
            this.pauseMovement();
            return;
        }

        const bonus = getItemStat(player.getMainHandItem(), 'Swing Range');
        this.swingRange = bonus > 0 && BASE_SWING_RANGE + bonus <= MAX_SWING_RANGE ? BASE_SWING_RANGE + bonus : null;

        this.scanBlackholes();
        this.expireTargetData();
        this.targets = this.getTargets();
        this.rememberSpawnLocations();

        if (this.target && !this.isTargetUsable(this.target)) this.setTarget(null);
        if (typeof this.externalTargetOptions.tickTarget === 'function') {
            if (!this.target) this.setTarget(this.bestTarget());
            if (this.externalTargetOptions.tickTarget(this.target) !== false) return;
        }

        const { preferMelee, moveInMelee, recover, slayerMobs } = this.externalTargetOptions;
        if (this.mobExit && this.keepTargetDuringJump()) return this.moveToMobExit(false);
        let acquiring = !this.target;
        const canApproach = !moveInMelee && Aote.originalSlot === -1;
        const direct = canApproach && !preferMelee;
        let melee = null;
        if (preferMelee && this.targets.length && (acquiring || !this.keepTargetDuringJump())) melee = this.bestMeleeTarget();
        if (!melee && slayerMobs) {
            const reselect =
                canApproach &&
                !recover &&
                !this.mobExit &&
                this.state !== STATES.BLOCKED &&
                !this.keepTargetDuringJump() &&
                Date.now() >= slayerMobs.nextSelectionAt;
            if (acquiring || reselect) {
                const next = this.selectSlayerMob(slayerMobs);
                if (next && !sameEntityInstance(next, this.target)) {
                    this.setTarget(next);
                    acquiring = true;
                }
            }
        } else if (!melee && acquiring) this.setTarget(this.bestTarget());
        if (direct && this.target) melee = this.bestMeleeTarget(this.target);
        if (melee) {
            this.setTarget(melee.target);
            if (this.state === STATES.PATHING) this.cancelPath();
            this.mobExit = null;
            this.pursuitProgress = null;
            this.engage(melee.position, melee.distance, melee.hit);
            return;
        }

        const position = this.getTargetPosition(this.target);
        if (this.tryMobExit(player, position)) return;
        if (this.state === STATES.BLOCKED) {
            this.blacklistTarget(this.target);
            this.setTarget(null);
            return;
        }
        if (!position) {
            if (acquiring) this.roam();
            else this.setTarget(null);
            return;
        }

        const distance = this.getDistanceToPlayer(position);
        const detour = this.needsDetour(position, distance);
        if (this.isPursuitStalled(distance.distance)) {
            this.blacklistTarget(this.target);
            this.setTarget(null);
            return;
        }

        const pathing = this.state === STATES.PATHING;
        const close = !pathing && canApproach && distance.distance <= this.attackRange + 0.35;
        const earlyHandoff =
            (pathing || (acquiring && preferMelee)) &&
            canApproach &&
            this.smoothApproach &&
            distance.distanceFlat <= EARLY_HANDOFF_DISTANCE &&
            this.canSeeTarget(this.target);
        if (!detour && !recover && (close || preferMelee || earlyHandoff)) {
            if (this.canWalkIntoReach(position, distance, earlyHandoff ? EARLY_HANDOFF_DISTANCE : PATH_HANDOFF_DISTANCE)) {
                if (pathing) this.cancelPath();
                return this.engage(position, distance);
            }
            if (close && this.terrain.stepIntoView(this.target, false, this.getMeleeReach(true), { slide: true })) {
                this.setState(STATES.FIGHTING);
                this.trackTarget();
                return;
            }
        }

        if (pathing) {
            if (
                direct &&
                !this.externalTargetOptions.useInteractionRange &&
                !this.blockedApproach &&
                !detour &&
                distance.distanceFlat <= PATH_HANDOFF_DISTANCE &&
                Math.abs(distance.distanceY) <= 2.5 &&
                this.canSeeTarget(this.target)
            ) {
                this.cancelPath();
                if (this.smoothApproach) return this.engage(position, distance);
                this.setState(STATES.FIGHTING);
                this.trackTarget();
                return;
            }
            if (!Pathfinder.isPathing()) {
                this.startPath(position);
                return;
            }
            this.tryApproachClicks(distance.distance);
            if (
                Date.now() - this.pathStartedAt >= REPATH_DELAY_MS &&
                this.pathTargetPosition &&
                this.getDistanceBetween(position, this.pathTargetPosition).distanceFlat >= REPATH_DISTANCE
            ) {
                this.startPath(position);
            }
            return;
        }

        if ((acquiring && preferMelee) || detour || this.needsPath(distance)) return this.startPath(position);

        this.engage(position, distance);
    }

    needsDetour(position, distance) {
        return distance.distanceFlat > this.followDistance && this.crossesAvoidPoint(position);
    }

    needsPath(distance, checkSight = true) {
        const pathThreshold = this.state === STATES.FIGHTING ? this.pathfindingThreshold + 2 : this.pathfindingThreshold;
        return (
            this.externalTargetOptions.recover ||
            distance.distanceFlat > pathThreshold ||
            (checkSight && !this.canSeeTarget(this.target)) ||
            (distance.distance > this.attackRange && Math.abs(distance.distanceY) > 2.5)
        );
    }

    nearbyDetour(player, position) {
        const points = this.externalTargetOptions.avoidPoints;
        if (!points || (this.state !== STATES.PATHING && this.state !== STATES.ROAMING) || Aote.originalSlot !== -1) return null;
        if (!points.some(([x, y, z]) => Math.abs(player.getY() - y) <= 3 && Math.hypot(player.getX() - x - 0.5, player.getZ() - z - 0.5) <= 6)) return null;
        const path = Pathfinder.getResult()?.path;
        const end = path && path[path.length - 1];
        if (!end || !this.crossesAvoidPoint(position || { x: end.x + 0.5, y: end.y + 1, z: end.z + 0.5 })) return null;
        return path;
    }

    tryMobExit(player, position) {
        const previous = this.mobExit;
        const { findMobExit, recover } = this.externalTargetOptions;
        const pathing = this.state === STATES.PATHING;
        if (findMobExit && pathing && Aote.originalSlot !== -1) return false;
        const blocked = pathing && this.blockedApproach && player.horizontalCollision && Aote.originalSlot === -1;
        const detour = this.nearbyDetour(player, position);
        if (!previous && !findMobExit && !blocked && !detour) return false;
        const now = Date.now();
        if (previous) {
            if (now < previous.walkUntil && this.getDistanceToPlayer(previous).distanceFlat > 0.3 && !this.crossesAvoidPoint(previous)) {
                this.moveToMobExit(false);
                return true;
            }
            this.mobExit = null;
            Client.stopMovement();
        }
        if (!player.onGround()) return false;
        const retry = previous && (previous.landing || player.getY() < previous.y - 0.5);
        if (previous && !retry) return false;
        const stuck = !!retry || this.state === STATES.BLOCKED || recover;
        const search = !!retry || ((blocked || stuck) && now >= this.nextExitSearch);
        // A smoothed turn can cut through a portal even when the underlying path goes around it.
        const path = detour || (search && pathing ? Pathfinder.getResult()?.path : null);
        if (findMobExit && pathing && !path?.length) return false;
        if (search) this.nextExitSearch = now + 750;
        const nodes = path && upcomingPathNodes(player, path);
        let exit = nodes && findWalkExit(player, nodes, this.terrain.safeStep, detour || recover ? 1.1 : 0.6);
        if (!exit && findMobExit) exit = findMobExit(player, position, this.terrain.safeStep, previous, search && stuck, nodes?.[0]);
        if (!exit) return false;
        this.cancelPath();
        this.mobExit = exit;
        this.setState(STATES.IDLE);
        this.pursuitProgress = null;
        this.moveToMobExit(!this.mobExit.walkUntil);
        return true;
    }

    moveToMobExit(jump) {
        const { x, y, z } = this.mobExit;
        Client.setKey('sprint', false);
        if (Math.hypot(x - Player.getX(), z - Player.getZ()) > 0.3) Movement.setKeysForStraightLineCoords(x, y, z, false, false);
        else Client.stopMovement();
        Client.setKey('space', jump);
    }

    setTarget(target) {
        if (sameEntityInstance(this.target, target)) return;

        this.cancelPath();
        this.terrain.hold();
        Rotations.stop();
        this.trackedTarget = null;
        this.target = target;
        this.pursuitProgress = null;
        if (!this.smoothApproach) this.nextAttackAt = 0;
        this.resetTravelClicks();
        this.setState(STATES.IDLE);

        this.trackTarget();
    }

    keepTargetDuringJump() {
        if (!this.externalTargetOptions.keepTargetAirborne || Date.now() - this.lastGroundedAt >= JUMP_TARGET_GRACE_MS) return false;
        const player = Player.getPlayer();
        return !!player && !player.onGround();
    }

    isPursuitStalled(distance) {
        if (this.externalTargets !== null && !this.externalTargetOptions.blacklistOnPathFailure) {
            this.pursuitProgress = null;
            return false;
        }

        const now = Date.now();
        const progress = this.pursuitProgress;
        if (!progress || distance <= progress.distance - PURSUIT_PROGRESS_DISTANCE) {
            this.pursuitProgress = { distance, checkedAt: now, stalledMs: 0 };
            return false;
        }

        // Pathfinding handles detours and recovery; only direct pursuit consumes this timeout.
        if (this.state !== STATES.PATHING && !this.keepTargetDuringJump()) progress.stalledMs += now - progress.checkedAt;
        progress.checkedAt = now;
        return progress.stalledMs >= PURSUIT_STALL_TIMEOUT_MS;
    }

    get attackRange() {
        return this.swingRange ?? ATTACK_REACH;
    }

    get smoothApproach() {
        return this.externalTargets === null || this.externalTargetOptions.smoothApproach === true;
    }

    get followDistance() {
        return (this.swingRange ?? BASE_SWING_RANGE) - FOLLOW_MARGIN;
    }

    getMeleeReach(useInteractionRange = this.externalTargetOptions.useInteractionRange) {
        if (this.swingRange !== null) return this.swingRange;
        if (useInteractionRange) return Math.min(this.attackRange + 0.35, Player.getPlayer().entityInteractionRange());
        return this.attackRange + 0.5;
    }

    getAimedEntity() {
        const aimed = Player.lookingAt();
        if (aimed instanceof Entity) return aimed;
        const player = Player.getPlayer();
        if (!this.swingRange || this.swingRange <= player.entityInteractionRange()) return null;

        // The vanilla crosshair can stop short of a SkyBlock longsword's reach.
        const eye = player.getEyePosition();
        const end = player.pick(this.swingRange, 1, false).getLocation();
        const bounds = player.getBoundingBox().expandTowards(end.subtract(eye)).inflate(1);
        const hit = net.minecraft.world.entity.projectile.ProjectileUtil.getEntityHitResult(
            player,
            eye,
            end,
            bounds,
            net.minecraft.world.entity.EntitySelector.CAN_BE_PICKED,
            eye.distanceToSqr(end)
        );
        return hit ? Entity.fromMC(hit.getEntity()) : null;
    }

    getHitboxDistance(target) {
        const entity = target.toMC ? target.toMC() : target;
        return Math.sqrt(entity.getBoundingBox().distanceToSqr(Player.getPlayer().getEyePosition()));
    }

    getMeleeGap(target) {
        return this.getHitboxDistance(target) - this.getMeleeReach(true);
    }

    canWalkIntoReach(position, distance, maxDistance = PATH_HANDOFF_DISTANCE) {
        const flat = distance.distanceFlat;
        if (!flat || flat > maxDistance || this.mobExit || Aote.originalSlot !== -1) return false;
        if (this.state === STATES.PATHING && this.blockedApproach) return false;
        const player = Player.getPlayer();
        // A low wall can hide a spider's eyes while leaving a hit visible from the end of the stride.
        if (!player.onGround() || this.needsPath(distance, false)) return false;
        const gap = this.getMeleeGap(this.target);
        if (gap <= 0 || gap >= flat) return false;
        const dx = (position.x - player.getX()) / flat;
        const dz = (position.z - player.getZ()) / flat;
        // The path goes to the mob's feet, but a visible hit just inside its hitbox can be closer.
        const length = gap + 0.15;
        if (stride(player, dx, dz, length, 0.65, false, this.terrain.safeStep) !== WALK) return false;
        const eye = player.getEyePosition().add(dx * length, 0, dz * length);
        return !!this.terrain.hit(this.target, this.getMeleeReach(true), eye);
    }

    trackTarget(hit = null) {
        if (!this.target) return;
        // Keep the same rotation and jitter while the visible part of the hitbox changes.
        this.meleeAim.reach = hit ? this.getMeleeReach(true) : this.getMeleeReach();
        this.meleeAim.point = hit?.aim;
        if (sameEntityInstance(this.trackedTarget, this.target) && Rotations.isTrackingEntity(this.target)) return;
        const rotationSpeed = this.externalTargetOptions.rotation?.rotationSpeed ?? (this.overrideRotationSpeed ? this.combatRotationSpeed : null);
        const options = rotationSpeed ? { rotationSpeed } : { speedMultiplier: 0.9 };
        options.retargetAngle = this.externalTargetOptions.retargetAngle;
        options.entityJitter = this.targetLockJitter;
        options.meleeAim = this.meleeAim;
        if (Rotations.trackEntity(this.target, options)) this.trackedTarget = this.target;
    }

    refreshTargetRotation() {
        if (!this.target) return;
        this.trackedTarget = null;
        this.trackTarget();
    }

    crossesAvoidPoint(position, landingOnly = false) {
        const points = this.externalTargetOptions.avoidPoints;
        if (!points) return false;
        const x = Player.getX();
        const y = Player.getY();
        const z = Player.getZ();
        const dx = position.x - x;
        const dz = position.z - z;
        const lengthSq = dx * dx + dz * dz;
        if (!lengthSq && !landingOnly) return false;
        // A visible target can be across a portal. Keep following the detour until the direct approach clears it.
        return points.some(([px, py, pz]) => {
            const ax = px + 0.5 - x;
            const az = pz + 0.5 - z;
            const t = landingOnly ? 1 : Math.min(1, (ax * dx + az * dz) / lengthSq);
            return t > 0 && Math.abs(y + t * (position.y - y) - py) <= 2 && Math.hypot(ax - t * dx, az - t * dz) <= 2;
        });
    }

    engage(position, distance, hit = null) {
        this.setState(STATES.FIGHTING);
        this.trackTarget(hit);

        const move = this.externalTargetOptions.moveInMelee;
        if (typeof move !== 'function' || !move(this.target, position, distance)) {
            if (this.crossesAvoidPoint(position)) this.terrain.hold();
            else if (hit) {
                const turning = this.smoothApproach && !hit.aimed && Rotations.isTurningToEntity(this.target);
                if (!this.terrain.followOnFoot(position, this.followDistance, turning)) this.terrain.hold();
            } else if (!this.terrain.approach(position, false, false, this.getMeleeGap(this.target))) return this.startPath(position, true);
        }

        this.tryApproachClicks(hit ? hit.distance : distance.distance, hit);
    }

    tryApproachClicks(distance, hit = null) {
        if (distance > this.attackRange + 0.35 && (!this.smoothApproach || this.getHitboxDistance(this.target) > PRE_SWING_RANGE)) {
            return this.tryTravelClicks(distance);
        }

        this.resetTravelClicks();
        const now = Date.now();
        if (now < this.nextAttackAt) return;
        const pathing = this.state === STATES.PATHING;
        if (!pathing && this.tryAttack(distance, now)) return;
        if (!this.smoothApproach || Aote.originalSlot !== -1 || this.externalTargetOptions.recover) return;
        if (pathing && (!PathRotations.rotationActive || this.blockedApproach)) return;

        const player = Player.getPlayer();
        if (player.isUsingItem()) return;
        const visible = hit || this.terrain.hit(this.target, PRE_SWING_RANGE, player.getEyePosition());
        if (!visible || visible.distance > PRE_SWING_RANGE) return;
        const aim = getMeleeAngles(this.target, PRE_SWING_RANGE, visible.aim);
        if (!aim) return;
        const turn = Math.hypot(MathUtils.getAngleDifference(Player.getYaw(), aim.yaw), Player.getPitch() - aim.pitch);
        const maxTurn = visible.distance <= 3 ? 60 : visible.distance <= 4 ? 35 : 20;
        if (turn > maxTurn) return;

        // A real click while turning could hit a bystander or start mining a block.
        swingMainHand();
        this.scheduleNextAttack(now);
    }

    isAimedAt(target, reach) {
        const checkAim = this.externalTargetOptions.checkAim;
        return checkAim ? checkAim(target, reach) : Raytrace.isLookingAtEntity(target, reach, true);
    }

    tryAttack(distance, now = Date.now()) {
        if (distance > this.attackRange + 0.35 || now < this.nextAttackAt) return false;
        if (!this.isAimedAt(this.target, this.getMeleeReach())) return false;

        this.clickMouse(now);
        return true;
    }

    clickMouse(now, overrideChance) {
        const rightClickChance = overrideChance ?? this.externalTargetOptions.rightClickChance ?? this.rightClickChance;
        if (Math.random() * 100 < rightClickChance) useItem();
        else Client.leftClick();
        this.scheduleNextAttack(now);
    }

    scheduleNextAttack(now) {
        const jitter = 0.82 + Math.random() * 0.36;
        this.nextAttackAt = Math.max(now - 50, this.nextAttackAt) + (1000 / this.attackCPS) * jitter;
    }

    resetTravelClicks() {
        this.nextTravelBurstAt = 0;
        this.travelClicksRemaining = 0;
    }

    tryTravelClicks(distance) {
        if (this.externalTargetOptions.travelClicks === false || distance <= this.attackRange + 0.35) {
            this.resetTravelClicks();
            return;
        }
        if (this.state === STATES.PATHING && (!PathRotations.rotationActive || Aote.originalSlot !== -1)) {
            this.resetTravelClicks();
            return;
        }

        const now = Date.now();
        if (!this.nextTravelBurstAt) {
            this.nextTravelBurstAt = now + this.travelClickInterval * 1000 * (0.7 + Math.random() * 0.6);
        }
        if (now >= this.nextTravelBurstAt && this.travelClicksRemaining === 0) {
            this.travelClicksRemaining = Math.max(1, Math.round(this.attackCPS * (0.7 + Math.random() * 0.6)));
            this.nextTravelBurstAt = now + this.travelClickInterval * 1000 * (0.7 + Math.random() * 0.6);
        }
        if (this.travelClicksRemaining > 0 && now >= this.nextAttackAt) {
            this.clickMouse(now);
            this.travelClicksRemaining--;
        }
    }

    startPath(position, blocked = false) {
        if (!this.isPositionSafe(position.x, position.y, position.z)) {
            this.setTarget(null);
            return;
        }

        // A jump can briefly break line of sight or make the path start point land in midair.
        if (this.keepTargetDuringJump()) {
            if (Pathfinder.isPathing()) return;
            const distance = this.getDistanceToPlayer(position);
            if (!blocked && distance.distanceFlat <= this.pathfindingThreshold && this.canSeeTarget(this.target)) this.engage(position, distance);
            else {
                this.terrain.hold();
                this.trackTarget();
            }
            return;
        }

        this.cancelPath();
        this.trackTarget();
        this.setState(STATES.PATHING);
        this.blockedApproach = blocked;
        this.pathStartedAt = Date.now();
        this.pathTargetPosition = { ...position };

        const candidateIds = new Set();
        const goals = [];
        const { slayerMobs, recover } = this.externalTargetOptions;
        const pathIds = !recover && slayerMobs && slayerMobs.pathIds;
        for (const target of this.targets) {
            const id = this.getTargetUuid(target);
            if (pathIds && !pathIds.has(id) && !sameEntityInstance(target, this.target)) continue;
            const targetPosition = this.usablePosition(target);
            if (!targetPosition) continue;
            candidateIds.add(id);
            goals.push(...this.buildPathGoals(targetPosition));
        }
        const token = ++this.pathToken;
        const followPath =
            blocked || this.externalTargetOptions.preferMelee || this.externalTargetOptions.useInteractionRange || this.crossesAvoidPoint(position);
        Pathfinder.addAvoidPoints(this.externalTargetOptions.avoidPoints, 3);
        Pathfinder.findPath(goals, (success) => this.onPathComplete(token, success), {
            allowWarpStarts: this.externalTargetOptions.allowWarpStarts !== false,
            alignBeforeMoving: this.externalTargetOptions.alignBeforeMoving?.(this.target),
            deferJumpOnTurn: !!slayerMobs,
            resolveEntityTarget: (result) => {
                if (token !== this.pathToken) return null;
                const selected = this.getPathResultTarget(result, candidateIds);
                if (!selected || (!sameEntityInstance(this.target, selected) && this.keepTargetDuringJump())) return null;
                const selectedPosition = this.getTargetPosition(selected);
                if (!selectedPosition) return null;

                this.pathTargetPosition = { ...selectedPosition };
                if (!sameEntityInstance(this.target, selected)) {
                    this.target = selected;
                    this.trackedTarget = null;
                    this.pursuitProgress = null;
                    if (!this.smoothApproach) this.nextAttackAt = 0;
                    this.resetTravelClicks();
                    this.trackTarget();
                }

                return { target: selected, goals: this.buildPathGoals(selectedPosition) };
            },
            // Turning to a visible mob too early cuts across the turn around a fence.
            entityTrackDistance: followPath ? 3 : EARLY_HANDOFF_DISTANCE,
            pitchJitter: () => this.pathPitchJitter,
            walkArrivalRadius: followPath ? 2.5 : PATH_HANDOFF_DISTANCE,
            avoidPoints: this.activeBlackholes,
            avoidRadius: Math.ceil(BLACKHOLE_AVOID_RADIUS),
            silent: true,
        });
    }

    getPathResultTarget(result, candidateIds) {
        const path = result?.path;
        const end = path && path.length ? path[path.length - 1] : null;
        if (!end) return this.isTargetUsable(this.target) ? this.target : null;

        // The asynchronous path can finish after a candidate has been reloaded.
        const best = this.targets.reduce((closest, candidate) => {
            if (!candidateIds.has(this.getTargetUuid(candidate))) return closest;
            const position = this.usablePosition(candidate);
            if (!position) return closest;
            const distance = this.getDistanceBetween(end, position).distance;
            return !closest || distance < closest.distance ? { target: candidate, distance } : closest;
        }, null);
        return best ? best.target : null;
    }

    onPathComplete(token, success) {
        if (token !== this.pathToken || this.state !== STATES.PATHING) return;

        this.pathTargetPosition = null;
        const target = this.target;
        if (!this.isTargetUsable(target)) return this.setTarget(null);
        const { onPathFailure } = this.externalTargetOptions;
        if (success || this.keepTargetDuringJump() || onPathFailure) {
            this.setState(STATES.FIGHTING);
            this.trackTarget();
            if (!success && onPathFailure) onPathFailure(target);
            return;
        }

        // The pathfinder clears movement after the callback. Try a local exit on the next tick before blacklisting.
        if (this.externalTargetOptions.findMobExit) {
            this.setState(STATES.BLOCKED);
            return;
        }
        if (this.externalTargets === null || this.externalTargetOptions.blacklistOnPathFailure) this.blacklistTarget(target);
        this.setTarget(null);
    }

    cancelPath() {
        this.pathToken++;
        this.pathTargetPosition = null;
        if (!this.externalTargetOptions.findMobExit) this.mobExit = null;
        if (this.state === STATES.PATHING || this.state === STATES.ROAMING || Pathfinder.isPathing()) Pathfinder.resetPath();
    }

    pauseMovement() {
        this.pursuitProgress = null;
        this.nextExitSearch = 0;
        if (this.state === STATES.IDLE && !this.trackedTarget && !this.mobExit) return;
        this.mobExit = null;
        this.cancelPath();
        this.terrain.hold();
        Rotations.stop();
        this.trackedTarget = null;
        this.resetTravelClicks();
        this.setState(STATES.IDLE);
    }

    rememberSpawnLocations() {
        const now = Date.now();
        this.spawnLocations = this.spawnLocations.filter((location) => now - location.lastSeen < ROAM_MEMORY_MS);
        if (!this.roamOrigin) this.roamOrigin = { x: Player.getX(), y: Player.getY(), z: Player.getZ() };
        for (const target of this.targets) {
            const position = this.getTargetPosition(target);
            if (!position || !this.isPositionSafe(position.x, position.y, position.z) || this.blacklistedTargets.has(this.getTargetUuid(target))) continue;
            this.roamOrigin = { ...position };
            const known = this.spawnLocations.find((location) => this.getDistanceBetween(location, position).distance < 4);
            if (known) known.lastSeen = now;
            else this.spawnLocations.push({ ...position, lastSeen: now });
        }
        this.spawnLocations.sort((a, b) => b.lastSeen - a.lastSeen);
        this.spawnLocations.length = Math.min(this.spawnLocations.length, 32);
    }

    isRoamPositionSafe(position) {
        if (!this.isPositionSafe(position.x, position.y, position.z)) return false;
        if (this.externalTargets !== null && this.externalTargetOptions.boundaryCheck) {
            return this.externalTargetOptions.boundaryCheck(position.x, position.y, position.z);
        }
        if (this.externalTargets !== null || this.targetNames.length) return true;
        return [...this.enabledPresets].some((name) => {
            const check = COMBAT_PRESETS[name]?.boundaryCheck;
            return !check || check(position.x, position.y, position.z);
        });
    }

    roam() {
        if (this.externalTargetOptions.roam === false) return;
        const now = Date.now();
        if (this.state === STATES.ROAMING) {
            if (now - this.pathStartedAt < ROAM_PATH_TIMEOUT_MS) return;
            this.cancelPath();
            this.setState(STATES.IDLE);
            this.nextRoamAt = now + 500;
        }
        if (now < this.nextRoamAt || !this.roamOrigin) return;
        if (this.externalTargets === null && !this.targetNames.length && !this.enabledPresets.size) return;

        const locations = this.spawnLocations.length ? this.spawnLocations : [this.roamOrigin];
        const anchor = locations[Math.floor(Math.random() * locations.length)];
        const goals = [];
        for (let attempt = 0; attempt < 16; attempt++) {
            const angle = Math.random() * Math.PI * 2;
            const radius = attempt === 0 ? 0 : 2 + Math.random() * 4;
            const x = Math.floor(anchor.x + Math.cos(angle) * radius);
            const z = Math.floor(anchor.z + Math.sin(angle) * radius);
            for (const offset of [0, 1, -1, 2, -2, 3, -3]) {
                const y = Math.floor(anchor.y) + offset;
                const position = { x: x + 0.5, y, z: z + 0.5 };
                if (!this.isRoamPositionSafe(position) || this.crossesAvoidPoint(position, true) || this.getDistanceToPlayer(position).distanceFlat < 3)
                    continue;
                if (!Pathfinder.isBlockWalkable(x, y, z) || !Pathfinder.isBlockWalkable(x, y + 1, z) || Pathfinder.isBlockWalkable(x, y - 1, z)) continue;
                goals.push([x, y - 1, z]);
                break;
            }
            if (goals.length >= 4) break;
        }
        this.nextRoamAt = now + 1000;
        if (!goals.length) return;

        this.cancelPath();
        Rotations.stop();
        this.trackedTarget = null;
        this.resetTravelClicks();
        this.setState(STATES.ROAMING);
        this.pathStartedAt = now;
        const token = ++this.pathToken;
        Pathfinder.addAvoidPoints(this.externalTargetOptions.avoidPoints, 3);
        Pathfinder.findPath(
            goals,
            (success) => {
                if (!this.enabled || token !== this.pathToken || this.state !== STATES.ROAMING) return;
                this.setState(STATES.IDLE);
                this.nextRoamAt = Date.now() + (success ? 100 + Math.random() * 300 : 1000 + Math.random() * 1000);
            },
            {
                allowWarpStarts: this.externalTargetOptions.allowWarpStarts !== false,
                pitchJitter: () => this.pathPitchJitter,
                walkArrivalRadius: 1.5,
                avoidPoints: this.activeBlackholes,
                avoidRadius: Math.ceil(BLACKHOLE_AVOID_RADIUS),
                silent: true,
            }
        );
    }

    setState(state) {
        this.state = state;
    }

    buildPathGoals(position) {
        const x = Math.floor(position.x);
        const y = Math.floor(position.y);
        const z = Math.floor(position.z);
        return [
            [x, y - 1, z],
            [x, y, z],
            [x, y + 1, z],
        ];
    }

    bestMeleeTarget(onlyTarget = null) {
        const aimed = onlyTarget ? null : this.getAimedEntity();
        const eyes = Player.getPlayer().getEyePosition();
        const reach = this.getMeleeReach(true);
        const inReach = (target, fromCrosshair = false) => {
            const position = this.getTargetPosition(target);
            if (!position) return null;
            const recovering = this.externalTargetOptions.recover && !fromCrosshair && this.sameTarget(target, this.target);
            if (recovering && !Rotations.isTurningToEntity(this.target)) return null;
            const hit = this.terrain.hit(target, reach, eyes, () => this.isAimedAt(target, reach));
            if (!hit) return null;
            const distance = this.getDistanceToPlayer(position);
            if (this.needsDetour(position, distance)) return null;
            return { target, position, distance, hit };
        };
        if (onlyTarget) return inReach(onlyTarget);
        if (aimed && this.isTargetUsable(aimed)) {
            const hit = inReach(aimed, true);
            if (hit) return hit;
        }
        const current = inReach(this.target);
        if (current) return current;

        let best = null;
        let bestScore = Infinity;
        const mobs = this.externalTargetOptions.slayerMobs;
        for (const target of this.targets) {
            const candidate = inReach(target);
            if (!candidate) continue;
            const bonus = mobs && mobs.priority.has(this.getTargetUuid(target)) ? mobs.bonus : 0;
            const score = candidate.distance.distance - bonus;
            if (score >= bestScore || !this.usablePosition(target)) continue;
            bestScore = score;
            best = candidate;
        }
        return best;
    }

    selectSlayerMob(mobs) {
        mobs.nextSelectionAt = Date.now() + SLAYER_RESELECT_MS;
        const options = [];
        for (const target of this.targets) {
            const position = this.usablePosition(target);
            if (!position) continue;
            const id = this.getTargetUuid(target);
            const { distance, distanceY } = this.getDistanceToPlayer(position);
            const turn = MathUtils.angleToPlayer([position.x, position.y, position.z]).distance;
            let score = distance + 0.5 * distanceY ** 2 + turn * 0.025;
            if (distance <= 30 && mobs.priority.has(id)) score -= mobs.bonus;
            if (this.crossesAvoidPoint(position)) score += 8;
            if (sameEntityInstance(target, this.target)) score -= SLAYER_SWITCH_MARGIN;
            options.push({ target, id, distance, score });
        }

        // Occlusion can only add cost. Stop casting rays once even a clear target cannot join the path search.
        options.sort((a, b) => a.score - b.score);
        let best = null;
        for (const option of options) {
            if (best && option.score > best.score + SLAYER_PATH_MARGIN) break;
            if (!this.canSeeTarget(option.target)) option.score += 12 + option.distance * 0.5;
            if (!best || option.score < best.score) best = option;
        }
        mobs.pathIds = new Set();
        if (!best) return null;
        for (const option of options) {
            // Do not let a path result undo a deliberate switch back to a better target.
            if (option !== best && sameEntityInstance(option.target, this.target)) continue;
            if (option.score <= best.score + SLAYER_PATH_MARGIN) mobs.pathIds.add(option.id);
        }
        return best.target;
    }

    bestTarget() {
        let best = null;
        let bestScore = Infinity;

        this.targets.forEach((target) => {
            const position = this.usablePosition(target);
            if (!position) return;

            const distance = this.getDistanceToPlayer(position).distance;
            const turn = MathUtils.angleToPlayer([position.x, position.y, position.z]).distance;
            const score = distance + turn * 0.025;
            if (score < bestScore) {
                best = target;
                bestScore = score;
            }
        });

        return best;
    }

    isTargetUsable(target) {
        return !!this.usablePosition(target) && this.targets.some((candidate) => sameEntityInstance(candidate, target));
    }

    usablePosition(target) {
        if (!target) return null;

        try {
            if (!this.isCombatTargetCandidate(target, true, this.externalTargetOptions.allowArmorStands, this.externalTargetOptions.ignoreArmorStandPickable))
                return null;

            const uuid = this.getTargetUuid(target);
            if (uuid && this.blacklistedTargets.has(uuid)) return null;

            const position = this.getTargetPosition(target);
            return position && this.isPositionSafe(position.x, position.y, position.z) ? position : null;
        } catch (e) {
            return null;
        }
    }

    sameTarget(first, second) {
        if (first === second) return true;
        if (!first || !second) return false;
        const firstUuid = this.getTargetUuid(first);
        return firstUuid !== null && firstUuid === this.getTargetUuid(second);
    }

    getTargetUuid(target) {
        try {
            const entity = target?.toMC ? target.toMC() : target;
            return entity?.getUUID?.()?.toString() || null;
        } catch (e) {
            return null;
        }
    }

    getTargetPosition(target) {
        if (!target) return null;
        try {
            const entity = target.toMC ? target.toMC() : target;
            if (!entity || !entity.getX) return null;
            return { x: entity.getX(), y: entity.getY(), z: entity.getZ() };
        } catch (e) {
            return null;
        }
    }

    getDistanceToPlayer(position) {
        return MathUtils.getDistanceToPlayer(position.x, position.y, position.z);
    }

    getDistanceBetween(first, second) {
        return MathUtils.getDistance(first.x, first.y, first.z, second.x, second.y, second.z);
    }

    canSeeTarget(target) {
        try {
            return Player.asPlayerMP()?.canSeeEntity(target) ?? true;
        } catch (e) {
            return true;
        }
    }

    blacklistTarget(target) {
        const uuid = this.getTargetUuid(target);
        if (!uuid) return;
        const index = Math.min(this.targetFailureCounts.get(uuid) || 0, PATH_FAILURE_BLACKLIST_MS.length - 1);
        this.targetFailureCounts.set(uuid, index + 1);
        this.blacklistedTargets.set(uuid, Date.now() + PATH_FAILURE_BLACKLIST_MS[index]);
    }

    expireTargetData() {
        const now = Date.now();
        for (const [uuid, expiry] of this.blacklistedTargets) {
            if (now >= expiry) this.blacklistedTargets.delete(uuid);
        }
        for (const [uuid, expiry] of this.visibleUntil) {
            if (now >= expiry) this.visibleUntil.delete(uuid);
        }
    }

    nametagCandidates(entities, entityClass) {
        return entities.filter((entity) => (!entityClass || entity.toMC() instanceof entityClass) && this.isCombatTargetCandidate(entity, true));
    }

    findMob(config, whitelist = null, priorityIds = null) {
        priorityIds?.clear();
        if (!config?.entityClass && !Array.isArray(config?.names)) return [];

        const names = Array.isArray(config.names)
            ? config.names
                  .filter((name) => typeof name === 'string')
                  .map((name) => name.trim().toLowerCase())
                  .filter(Boolean)
            : null;
        if (names && !names.length) return [];

        const isExcluded = createMobExclusionCheck(whitelist);
        const entities = names ? config.entities || World.getAllEntities() : World.getAllEntitiesOfType(config.entityClass);
        const nametagMobs = names ? (config.nametagMobs ?? this.nametagCandidates(entities, config.entityClass)) : [];
        const mobs = entities.filter((entity) => {
            try {
                if (isExcluded && isExcluded(entity.getUUID())) return false;
                if (!this.isCombatTargetCandidate(entity, config.allowInvisible)) return false;
                if (config.entityClass && !(entity.toMC() instanceof config.entityClass)) return false;
                if (this.isTargetNameBlacklisted(entity)) return false;
                if (config.boundaryCheck && !config.boundaryCheck(entity.getX(), entity.getY(), entity.getZ())) return false;
                if (config.entityCheck && !config.entityCheck(entity.toMC())) return false;

                return this.isVisibleOrRecent(entity, config.checkVisibility);
            } catch (e) {
                console.error('V5 Combat Bot target scan error: ' + e);
                return false;
            }
        });
        const candidates = new Map(mobs.map((mob) => [this.getTargetUuid(mob), mob]));
        if (!names) return [...candidates.values()];

        const targets = new Map();
        const priorityNames = (config.priorityNames || []).map((name) => name.toLowerCase());
        for (const entity of entities) {
            try {
                const alias = typeof config.mobAlias === 'function' ? config.mobAlias(entity.toMC()) : null;
                const name = alias ?? this.getCleanEntityName(entity);
                if (!names.some((candidate) => name.includes(candidate)) || this.isTargetNameBlacklisted(entity, alias)) continue;
                if (config.labelCheck && !config.labelCheck(name)) continue;

                const raw = entity.toMC();
                let target =
                    raw instanceof ArmorStandEntity || raw instanceof TextDisplay
                        ? this.resolveNametagTarget(entity, nametagMobs, config.labelRange ?? NAMETAG_MOB_RANGE, config.labelDistanceSq)
                        : entity;
                if (target && config.labelTarget) target = config.labelTarget(name, target);
                if (!target) continue;
                const uuid = this.getTargetUuid(target);
                if (!candidates.has(uuid)) continue;
                targets.set(uuid, target);
                if (priorityIds && priorityNames.some((priorityName) => name.includes(priorityName))) priorityIds.add(uuid);
            } catch (e) {
                console.error('V5 Combat Bot target scan error: ' + e);
            }
        }

        return [...targets.values()];
    }

    isCombatTargetCandidate(entity, allowInvisible = false, allowArmorStands = false, ignoreArmorStandPickable = false) {
        try {
            const mcEntity = entity?.toMC ? entity.toMC() : entity;
            if (mcEntity instanceof PlayerEntity) {
                const uuid = mcEntity.getUUID();
                if (uuid.version() !== 2 || String(uuid) === String(Player.getUUID())) return false;
            } else if (mcEntity instanceof ArmorStandEntity) {
                if (!allowArmorStands || (!ignoreArmorStandPickable && !mcEntity.isPickable())) return false;
            } else if (!(mcEntity instanceof MobEntity)) {
                return false;
            }

            return !mcEntity.isSpectator() && isLoadedEntity(mcEntity) && (allowInvisible || !entity.isInvisible?.()) && !entity.isDead?.();
        } catch (e) {
            return false;
        }
    }

    resolveNametagTarget(namedEntity, mobs, maxDistance = NAMETAG_MOB_RANGE, labelDistanceSq = null) {
        const mcEntity = namedEntity.toMC ? namedEntity.toMC() : namedEntity;
        if (mcEntity.isRemoved?.() || namedEntity.isDead?.()) return null;

        const point = mcEntity.position();

        const maxDistanceSq = maxDistance ** 2;
        let closest = null;
        let closestDistanceSq = Infinity;

        for (const mob of mobs) {
            try {
                const entity = mob.toMC ? mob.toMC() : mob;
                const gapSq = entity.getBoundingBox().distanceToSqr(point);
                if (gapSq > maxDistanceSq) continue;
                const distanceSq = labelDistanceSq ? labelDistanceSq(entity, point) : gapSq;
                if (distanceSq < closestDistanceSq) {
                    closest = mob;
                    closestDistanceSq = distanceSq;
                }
            } catch (e) {
                console.error('V5 Combat Bot target scan error: ' + e);
            }
        }

        return closest;
    }

    getCleanEntityName(entity) {
        const raw = entity.toMC ? entity.toMC() : entity;
        if (raw instanceof TextDisplay) {
            const state = raw.textRenderState();
            if (state) return ChatLib.removeFormatting(String(state.text().getString())).toLowerCase();
        }
        return ChatLib.removeFormatting(String(entity.getName()?.getString?.() ?? entity.getName())).toLowerCase();
    }

    isVisibleOrRecent(entity, checkVisibility) {
        if (!checkVisibility) return true;

        const uuid = this.getTargetUuid(entity);
        if (!uuid) return false;

        if (this.canSeeTarget(entity)) {
            this.visibleUntil.set(uuid, Date.now() + VISIBILITY_GRACE_MS);
            return true;
        }

        return (this.visibleUntil.get(uuid) || 0) > Date.now();
    }

    getTargets() {
        const targets =
            this.externalTargets !== null
                ? this.externalTargets.filter(isLoadedEntity)
                : this.targetNames.length
                  ? this.findMob({ names: this.targetNames })
                  : [];
        if (this.externalTargets === null) this.enabledPresets.forEach((name) => targets.push(...this.findMob(COMBAT_PRESETS[name])));
        return [...new Map(targets.map((target) => [this.getTargetUuid(target), target])).values()].filter((target) => !this.isTargetNameBlacklisted(target));
    }

    isTargetNameBlacklisted(target, alias = null) {
        if (!this.targetNameBlacklist.length) return false;
        try {
            const name = this.getCleanEntityName(target);
            return this.targetNameBlacklist.some((blocked) => name.includes(blocked) || (alias && alias.includes(blocked)));
        } catch (e) {
            return false;
        }
    }

    setExternalTargets(targets, options = null) {
        this.externalTargets = Array.isArray(targets) ? targets : [];
        this.externalTargetOptions = options ?? EMPTY_TARGET_OPTIONS;
    }

    fightExternalTargets(targets, options) {
        this.setExternalTargets(targets, options);
        this.toggle(true, options?.owner ?? true);
        const candidates = this.getTargets();
        return candidates.some((target) => this.usablePosition(target));
    }

    clearExternalTargets() {
        this.externalTargets = null;
        this.externalTargetOptions = EMPTY_TARGET_OPTIONS;
    }

    scanBlackholes() {
        if (++this.scanTicker % BLACKHOLE_SCAN_INTERVAL !== 0) return;

        const player = { x: Player.getX(), y: Player.getY(), z: Player.getZ() };
        const now = Date.now();

        for (const stand of World.getAllEntitiesOfType(ArmorStandEntity) || []) {
            try {
                const position = { x: stand.getX(), y: stand.getY(), z: stand.getZ() };
                if (
                    Math.abs(position.x - player.x) > BLACKHOLE_SCAN_RADIUS ||
                    Math.abs(position.y - player.y) > BLACKHOLE_SCAN_Y_RANGE ||
                    Math.abs(position.z - player.z) > BLACKHOLE_SCAN_RADIUS ||
                    !this.isBlackholeHead(stand.getStackInSlot(5))
                ) {
                    continue;
                }

                const known = this.activeBlackholes.find((blackhole) => this.getDistanceBetween(blackhole, position).distanceFlat <= BLACKHOLE_MERGE_RADIUS);
                if (known) Object.assign(known, position, { lastSeen: now });
                else this.activeBlackholes.push({ ...position, lastSeen: now });
            } catch (e) {
                console.error('V5 Combat Bot blackhole scan error: ' + e);
            }
        }

        this.activeBlackholes = this.activeBlackholes.filter((blackhole) => now - blackhole.lastSeen <= BLACKHOLE_MEMORY_MS);
    }

    isBlackholeHead(item) {
        try {
            const stack = item?.toMC ? item.toMC() : item;
            const profile = stack?.get(net.minecraft.core.component.DataComponents.PROFILE)?.partialProfile?.()?.toString() || '';
            if (!profile) return false;

            for (const texture of BLACKHOLE_TEXTURES) {
                if (profile.includes(texture)) return true;
            }
        } catch (e) {
            console.error('V5 Combat Bot blackhole texture error: ' + e);
        }
        return false;
    }

    isPositionSafe(x, y, z) {
        return this.activeBlackholes.every((blackhole) => this.getDistanceBetween({ x, y, z }, blackhole).distanceFlat >= BLACKHOLE_AVOID_RADIUS);
    }

    renderTargets() {
        this.targets.forEach((target) => {
            const blacklisted = this.blacklistedTargets.has(this.getTargetUuid(target));
            if (blacklisted ? !isLoadedEntity(target) : !this.usablePosition(target)) return;

            const entity = target.toMC ? target.toMC() : target;
            const selected = this.sameTarget(target, this.target);
            const color = blacklisted ? new RenderColor(0, 0, 0, 150) : selected ? new RenderColor(255, 0, 0, 100) : new RenderColor(0, 70, 200, 100);
            Render3D.drawHitbox(entity, color, selected ? 7 : 3, true);
        });

        this.activeBlackholes.forEach((blackhole) => {
            Render3D.drawFilledBox(new Vec3d(blackhole.x - 0.5, blackhole.y + 0.5, blackhole.z - 0.5), new RenderColor(0, 0, 0, 150), true);
        });
    }

    getTargetDisplayName(target) {
        if (!target) return 'None';
        try {
            const name = ChatLib.removeFormatting(String(target.getName?.()?.getString?.() ?? target.getName?.() ?? target.name ?? '')).trim();
            if (/^[\x20-\x7e]+$/.test(name)) return name;
            // The overlay font does not cover every language used by localized entity names.
            const entity = target.toMC ? target.toMC() : target;
            return String(entity.getType().getDescriptionId())
                .split('.')
                .pop()
                .replace(/_/g, ' ')
                .replace(/\b\w/g, (letter) => letter.toUpperCase());
        } catch (e) {
            return 'Unknown';
        }
    }

    onEnable() {
        this.lastGroundedAt = Date.now();
        this.spawnLocations = [];
        this.roamOrigin = null;
        this.nextRoamAt = 0;
        this.resetTravelClicks();
        this.activeBlackholes = [];
        this.scanTicker = 0;
        if (!this.isParentManaged) {
            this.message(this.targetNames.length || this.enabledPresets.size ? '&aEnabled' : '&eEnabled, but no targets are configured.');
        }
    }

    onDisable() {
        if (!this.isParentManaged) this.message('&cDisabled');
        this.resetCombat();
    }

    resetCombat() {
        this.cancelPath();
        this.terrain.hold();
        Rotations.stop();
        this.clearExternalTargets();
        this.targets = [];
        this.target = null;
        this.trackedTarget = null;
        this.pursuitProgress = null;
        this.mobExit = null;
        this.nextExitSearch = 0;
        this.state = STATES.IDLE;
        this.nextAttackAt = 0;
        this.resetTravelClicks();
        this.spawnLocations = [];
        this.roamOrigin = null;
        this.nextRoamAt = 0;
        this.blacklistedTargets.clear();
        this.targetFailureCounts.clear();
        this.visibleUntil.clear();
        this.activeBlackholes = [];
    }
}

export const CombatBot = new Combat();

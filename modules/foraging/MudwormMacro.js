import { OverlayManager } from '../../gui/OverlayUtils';
import { ModuleBase } from '../../utils/ModuleBase';
import { getModuleElapsedMs } from '../../utils/MacroState';
import { FastEtherwarp } from '../../utils/FastEtherwarp';
import { sendCommand } from '../../utils/player/Actions';
import { Rotations } from '../../utils/player/Rotations';
import { ScheduleTask } from '../../utils/ScheduleTask';

const ItemDisplay = Java.type('net.minecraft.world.entity.Display$ItemDisplay');
const AABB = net.minecraft.world.phys.AABB;
const FALLBACK_TARGET = { x: -648, y: 124, z: 5 };
const TORRHUS_FALLBACK_TARGET = { x: -608, y: 104, z: 248 };
const TARGET_TIMEOUT_MS = 2000;
const ENTITY_LOAD_WAIT_TICKS = 60;
const FALLBACK_WAIT_MS = 1000;
const GALATEA_HUB_DELAY_MS = 5000;

class MudwormMacro extends ModuleBase {
    constructor() {
        super({
            name: 'Mudworm Etherwarp Nuker',
            subcategory: 'Foraging',
            description: 'Etherwarps to Mudworm and clicks thems.',
            isMacro: true,
        });
        this.bindToggleKey();

        this.autoRewarp = 'Warp Galatea';
        this.addMultiToggle(
            'Auto Rewarp',
            ['Disabled', 'Warp Galatea', 'Warp Torrhus'],
            true,
            (options) => (this.autoRewarp = options.find((option) => option.enabled)?.name || 'Disabled'),
            null,
            this.autoRewarp
        );

        this.processedTargets = new Set();
        this.busy = false;
        this.rewarping = false;
        this.rewarpToken = 0;
        this.waitingForEntities = false;
        this.waitingForHubWorld = false;
        this.waitingForGalateaWorld = false;
        this.lastGalateaWarpAt = 0;
        this.currentTarget = null;
        this.targetStartedAt = 0;
        this.fallbackChecked = false;
        this.fallbackWaitUntil = 0;
        this.checkingFallback = false;

        this.createOverlay(
            [
                {
                    title: 'Status',
                    data: {
                        Status: () =>
                            this.rewarping
                                ? 'Rewarping'
                                : this.waitingForEntities
                                  ? 'Waiting for entities'
                                  : this.checkingFallback
                                    ? 'Checking fallback'
                                    : this.busy
                                      ? 'Working'
                                      : 'Scanning',
                        Grass: () => OverlayManager.getTrackedValue(this.oid, 'clicks', 0),
                        'Grass/hr': () => this.getHourlyRate('clicks'),
                        Shards: () => OverlayManager.getTrackedValue(this.oid, 'shards', 0),
                        'Shards/hr': () => this.getHourlyRate('shards'),
                    },
                },
            ],
            { sessionTrackedValues: { clicks: 0, shards: 0 } }
        );

        this.on('tick', () => this.onTick());
        this.on('actionBar', (text) => {
            if (!this.enabled || this.rewarping || !ChatLib.removeFormatting(text).includes('NOT ENOUGH MANA')) return;
            this.rewarp('Not enough mana.');
        }).setCriteria('${text}');
        this.on('chat', (event) => this.trackShards(event));
        this.on('worldUnload', () => this.onWorldUnload());
        this.on('worldLoad', () => this.onWorldLoad());
    }

    onTick() {
        if (this.rewarping || !World.isLoaded()) return;
        let targets;
        if (this.waitingForEntities) {
            targets = this.getTargets();
            if (!targets.size) return;
            this.waitingForEntities = false;
            this.message('&aResumed.');
        }
        if (this.currentTarget && Date.now() - this.targetStartedAt >= TARGET_TIMEOUT_MS) return this.blacklistCurrentTarget();
        if (this.busy || FastEtherwarp.isPathing()) return;

        targets ??= this.getTargets();
        this.processedTargets.forEach((key) => {
            if (!targets.has(key)) this.processedTargets.delete(key);
        });

        let target;
        let nearest = Infinity;
        for (const candidate of targets.values()) {
            if (this.processedTargets.has(candidate.key)) continue;
            const distance = this.distanceSq(candidate);
            if (distance < nearest) {
                target = candidate;
                nearest = distance;
            }
        }
        if (!target) {
            if (!this.fallbackChecked) return this.checkFallback();
            if (Date.now() < this.fallbackWaitUntil) return;
            return this.rewarp('No valid Mudworm targets.');
        }

        this.busy = true;
        this.currentTarget = target;
        this.targetStartedAt = Date.now();
        this.fallbackChecked = false;
        this.fallbackWaitUntil = 0;
        const started = FastEtherwarp.findPath(target, {
            silent: true,
            onSuccess: () => this.clickTarget(target),
            onFail: () => this.finishTarget(target),
        });
        if (!started) this.finishTarget(target);
    }

    getTargets() {
        const targets = new Map();
        World.getAllEntities().forEach((entity) => {
            const display = entity.toMC();
            if (!(display instanceof ItemDisplay) || display.getY() < 80) return;

            const x = Math.floor(display.getX());
            const y = Math.floor(display.getY());
            const z = Math.floor(display.getZ());
            const key = `${x},${y},${z}`;
            targets.set(key, { x, y, z, key, id: display.getId() });
        });
        return targets;
    }

    isTargetLoaded({ id, x, y, z }) {
        const world = World.getWorld();
        if (!world) return false;
        const matches = (entity) =>
            entity instanceof ItemDisplay &&
            !entity.isRemoved() &&
            Math.floor(entity.getX()) === x &&
            Math.floor(entity.getY()) === y &&
            Math.floor(entity.getZ()) === z;
        if (matches(world.getEntity(id))) return true;
        // A reloaded display can have a new ID and a zero-size box on a block boundary.
        const box = new AABB(x - 0.01, y - 0.01, z - 0.01, x + 1, y + 1, z + 1);
        for (const display of world.getEntitiesOfClass(ItemDisplay, box)) {
            if (matches(display)) return true;
        }
        return false;
    }

    clickTarget(target) {
        if (!this.enabled || this.currentTarget !== target) return;
        Rotations.lookAtAngles(Player.getYaw(), 90, { speedMultiplier: 420691337161 });
        ScheduleTask(1, () => {
            if (this.currentTarget !== target) return;
            if (!this.isTargetLoaded(target)) return this.stopCurrentAction();
            Client.leftClick();
            OverlayManager.incrementTrackedValue(this.oid, 'clicks');
            this.finishTarget(target);
        });
    }

    finishTarget(target) {
        if (!this.enabled || this.currentTarget !== target) return;
        this.processedTargets.add(target.key);
        this.currentTarget = null;
        this.targetStartedAt = 0;
        this.busy = false;
    }

    blacklistCurrentTarget() {
        const target = this.currentTarget;
        this.stopCurrentAction();
        if (target) this.processedTargets.add(target.key);
    }

    checkFallback() {
        this.busy = true;
        this.checkingFallback = true;
        const token = this.rewarpToken;
        const started = FastEtherwarp.findPath(this.autoRewarp === 'Warp Torrhus' ? TORRHUS_FALLBACK_TARGET : FALLBACK_TARGET, {
            silent: true,
            onSuccess: this.guardCallback(() => {
                if (token === this.rewarpToken) this.finishFallback();
            }),
            onFail: this.guardCallback(() => {
                if (token === this.rewarpToken) this.failFallback();
            }),
        });
        if (!started) this.failFallback();
    }

    finishFallback() {
        this.busy = false;
        this.checkingFallback = false;
        this.fallbackChecked = true;
        this.fallbackWaitUntil = Date.now() + FALLBACK_WAIT_MS;
    }

    failFallback() {
        if (this.autoRewarp === 'Disabled') return this.finishFallback();
        this.rewarp('Fallback etherwarp failed.');
    }

    trackShards(event) {
        if (!this.enabled) return;

        const rawMessage = event?.message?.getUnformattedText?.() ?? event?.message?.getString?.() ?? event?.message ?? event ?? '';
        const message = ChatLib.removeFormatting(String(rawMessage));
        if (!message.includes('Mudworm Shard')) return;

        OverlayManager.incrementTrackedValue(this.oid, 'shards', Number(message.match(/\bx(\d+)\b/i)?.[1]) || 1);
    }

    getHourlyRate(key) {
        const elapsedMs = getModuleElapsedMs(this.name);
        if (elapsedMs <= 0) return 0;
        return Math.round((OverlayManager.getTrackedValue(this.oid, key, 0) * 3600000) / elapsedMs);
    }

    onWorldUnload() {
        this.stopCurrentAction();
        this.processedTargets.clear();
        this.checkingFallback = false;
        this.fallbackChecked = false;
        this.fallbackWaitUntil = 0;
        if (this.waitingForHubWorld) {
            this.waitingForHubWorld = false;
            return;
        }
        this.rewarpToken++;
        this.waitingForEntities = this.waitingForGalateaWorld;
        this.waitingForGalateaWorld = false;
        this.rewarping = false;
    }

    onWorldLoad() {
        if (!this.waitingForEntities) return;

        this.scheduleTask(ENTITY_LOAD_WAIT_TICKS, () => {
            if (!this.enabled || !this.waitingForEntities) return;
            this.waitingForEntities = false;
            this.message('&aResumed.');
        });
    }

    get allowRestartWarp() {
        return this.autoRewarp !== 'Disabled';
    }

    onServerRestart() {
        if (!this.rewarping) this.rewarp('Server restarting.');
    }

    rewarp(reason = 'Not enough mana.') {
        if (this.autoRewarp === 'Disabled') return;

        this.rewarping = true;
        this.waitingForHubWorld = false;
        this.waitingForEntities = false;
        this.waitingForGalateaWorld = false;
        this.processedTargets.clear();
        this.fallbackChecked = false;
        this.fallbackWaitUntil = 0;
        this.checkingFallback = false;
        this.stopCurrentAction();
        const destination = this.autoRewarp === 'Warp Torrhus' ? 'torrhus' : 'galatea';

        this.message(`&e${reason} Rewarping...`);
        const token = ++this.rewarpToken;
        const runHubWarp = () => {
            if (!this.enabled || token !== this.rewarpToken) return;

            const remainingMs = this.lastGalateaWarpAt + GALATEA_HUB_DELAY_MS - Date.now();
            if (remainingMs > 0) return this.scheduleTask(Math.ceil(remainingMs / 50), runHubWarp);

            this.waitingForHubWorld = true;
            sendCommand('warp hub');
            ScheduleTask(100, () => {
                if (!this.enabled || token !== this.rewarpToken) return;
                this.waitingForHubWorld = false;
                this.waitingForGalateaWorld = true;
                this.lastGalateaWarpAt = Date.now();
                sendCommand(`warp ${destination}`);
            });
        };
        runHubWarp();
    }

    distanceSq(target) {
        return (Player.getX() - target.x) ** 2 + (Player.getY() - target.y) ** 2 + (Player.getZ() - target.z) ** 2;
    }

    stopCurrentAction() {
        if (this.busy && FastEtherwarp.isPathing()) FastEtherwarp.cancel(true);
        if (this.busy) Rotations.stop();
        this.currentTarget = null;
        this.targetStartedAt = 0;
        this.busy = false;
    }

    isExpectedTeleport(details) {
        return this.rewarping || (this.busy && FastEtherwarp.isExpectedTeleport(details));
    }

    onFailsafeTrigger(event) {
        if (!this.enabled || event.scope !== 'global' || event.infoOnly) return;
        const { type, intensity, details } = event;
        if (type === 'Repeated Death' && details.count >= 3) return this.stopForFailsafe(event.reason, type);
        if (this.rewarping || this.waitingForEntities) return;
        if ((type === 'TP' || type === 'Velocity') && intensity >= 50) return this.stopForFailsafe(event.reason, type);
        if (type === 'Rotation' && this.currentTarget && intensity >= 50) return this.stopForFailsafe(event.reason, type);
        if (type === 'Slot Change' && details.toSlot !== this.harvestSlot + 1 && details.toSlot !== FastEtherwarp.getEtherwarpSlot() + 1) {
            this.stopForFailsafe(event.reason, type);
        }
    }

    onEnable() {
        this.harvestSlot = Player.getHeldItemIndex();
        this.message('&aEnabled.');
    }

    onDisable() {
        this.rewarpToken++;
        this.rewarping = false;
        this.waitingForHubWorld = false;
        this.waitingForEntities = false;
        this.waitingForGalateaWorld = false;
        this.processedTargets.clear();
        this.fallbackChecked = false;
        this.fallbackWaitUntil = 0;
        this.checkingFallback = false;
        this.stopCurrentAction();
        this.message('&cDisabled.');
    }
}

new MudwormMacro();

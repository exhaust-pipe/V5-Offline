import { ArmorStandEntity, BP, MobEntity, PlayerEntity } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { ClientboundSetEntityMotionPacket } from '../../utils/Packets';
import { Mouse } from '../../utils/Ungrab';
import { randomFloat, randomInt } from '../../utils/Utils';
import { clickSlot, getGuiName } from '../../utils/player/Inventory';
import { Rotations } from '../../utils/player/Rotations';

const MAX_HOOK_OFFSET_SQ = 1.2 ** 2;
const GROUND_MISS_TICKS = 61;
const rodDelay = () => randomInt(2, 5) * 50;
const sampleDelay = ({ low, high }, unit = 1) => randomInt(low * unit, high * unit);

function isAliveByLabel(entity) {
    const name = ChatLib.removeFormatting(entity.getName().getString());
    if (!name.includes('❤')) return null;
    return !/(?:^|\s)0(?:\.0+)?[kmb]?(?:\s*\/\s*[\d,.]+[kmb]?)?\s*❤/i.test(name);
}

function isLiveMob(world, target) {
    if (!(target instanceof net.minecraft.world.entity.LivingEntity) || target.isRemoved() || target.isDeadOrDying()) return false;
    const entity = world.getEntity(target.getId());
    if (!entity || !entity.equals(target)) return false;
    if (target instanceof PlayerEntity && target.getUUID().version() !== 2) return false;

    const alive = isAliveByLabel(target);
    if (alive !== null) return alive;
    if (target instanceof ArmorStandEntity) return false;
    if (target instanceof MobEntity || target.getMaxHealth() >= 500_000_000) return true;

    const area = target.getBoundingBox().inflate(1, 2, 1);
    for (const stand of world.getEntitiesOfClass(ArmorStandEntity, area)) {
        if (isAliveByLabel(stand)) return true;
    }
    return false;
}

function inLiquid(world, hook) {
    return (
        hook.isInLiquid() ||
        !world.getFluidState(hook.blockPosition()).isEmpty() ||
        !world.getFluidState(BP.containing(hook.getX(), hook.getY() - 0.3, hook.getZ())).isEmpty()
    );
}

class HookCheck {
    constructor(id) {
        this.id = id;
        this.path = [];
        this.offPathTicks = 0;
        this.corrections = 0;
        this.groundTicks = 0;
    }

    offPath(hook, target) {
        const actual = hook.position();
        if (!this.velocity) {
            const motion = this.serverMotion ?? hook.getDeltaMovement();
            if (!motion.lengthSqr()) return false;
            this.velocity = motion;
            this.position = actual;
            this.path.push(actual);
        }

        // Simulate the free hook without creating a second entity that would replace player.fishing.
        const catchUp = actual.distanceToSqr(this.position) > MAX_HOOK_OFFSET_SQ && actual.subtract(this.position).dot(this.velocity) > 0;
        for (let i = 0; i < (catchUp ? 2 : 1); i++) {
            const motion = this.velocity.add(0, -0.03, 0);
            this.position = this.position.add(motion);
            this.velocity = motion.scale(0.92);
            this.path.push(this.position);
            if (this.path.length > 60) this.path.shift();
        }

        if (!(target instanceof ArmorStandEntity) || this.path.some((point) => actual.distanceToSqr(point) <= MAX_HOOK_OFFSET_SQ)) {
            this.offPathTicks = 0;
            return false;
        }
        if (++this.offPathTicks <= 5) return false;
        if (++this.corrections > 2) return true;
        if (this.serverMotion) {
            this.position = actual;
            this.velocity = this.serverMotion;
        }
        this.offPathTicks = -30;
        return false;
    }
}

class FishingHelper extends ModuleBase {
    constructor() {
        super({
            name: 'Fishing Helper',
            subcategory: 'Skills',
            description: 'Reel and recast on bites or hooked mobs, with optional pet swaps.',
            tooltip: 'Hold a fishing rod and aim at the spot to fish before enabling.',
            autoDisableOnWorldUnload: true,
            isMacro: true,
        });
        this.bindToggleKey();

        this.rodCheck = this.addToggle(
            'Rod macro check',
            () => this.resetChecks(),
            'Stop on repeated hook trajectory deviations or four consecutive casts onto land.',
            true
        );
        this.reelDelay = this.addRangeSlider('Reel reaction (ms)', 0, 500, { low: 100, high: 300 });
        this.recastTimeout = this.addSlider(
            'Recast timeout (s)',
            5,
            60,
            15,
            null,
            'Recast if no fish bites within this time. The timer starts after the Slugfish wait and restarts when a menu closes.'
        );
        this.extraChance = this.addSlider('Extra recast delay chance (%)', 0, 100, 10);
        this.extraDelay = this.addRangeSlider(
            'Extra recast delay (ms)',
            0,
            2000,
            { low: 300, high: 800 },
            null,
            'Added to the usual 100–250 ms pause after reeling. Does not affect the first cast.'
        );
        this.lockAngle = this.addToggle(
            'Lock angle',
            () => this.syncAngleLock(),
            'Release the mouse while fishing. Set the rotation range to 0 to keep a fixed view.'
        );
        this.turnRange = this.addSlider(
            'Rotation range (°)',
            0,
            5,
            3,
            () => this.stopTurn(),
            'Maximum yaw and pitch offset from the view at startup. Set to 0 to disable.'
        );
        this.turnRange.step = 0.1;
        this.turnRange.precision = 1;
        this.turnInterval = this.addRangeSlider('Rotation interval (s)', 1, 30, { low: 5, high: 20 }, () => (this.nextTurnAt = null));
        this.syncAngleLock();
        this.petSwapRecast = this.addToggle('Pet swap after recast');
        this.petSlotRecast = this.addSlider('Pet slot (recast)', 10, 43, 10);
        this.slugfishMode = this.addToggle('Slugfish Mode', (v) => (this.slugfishWaitTime.visible = v));
        this.slugfishWaitTime = this.addSlider('Slugfish wait time', 0, 30, 0);
        this.slugfishWaitTime.visible = false;

        this.on('tick', () => this.tick());
        this.on('packetReceived', (packet) => {
            if (!this.rodCheck.enabled || packet.id() !== Player.getPlayer()?.fishing?.getId()) return;
            const motion = packet.movement();
            if (motion.lengthSqr()) this.getHookCheck(packet.id()).serverMotion = motion;
        }).setFilteredClass(ClientboundSetEntityMotionPacket);
    }

    resetChecks() {
        this.check = null;
        this.groundMisses = 0;
    }

    getHookCheck(id) {
        if (this.check?.id !== id) this.check = new HookCheck(id);
        return this.check;
    }

    syncAngleLock() {
        const locked = this.lockAngle.enabled;
        this.turnRange.visible = locked;
        this.turnInterval.visible = locked;
        if (!this.enabled || !locked) {
            this.stopTurn();
            if (this.restoreMouse) Mouse.regrab();
            this.restoreMouse = false;
            return;
        }

        if (!Client.isUngrabbed()) {
            this.restoreMouse = true;
            Mouse.ungrab();
        }
        this.nextTurnAt = Date.now() + sampleDelay(this.turnInterval.value, 1000);
    }

    stopTurn() {
        if (this.turnRequest && Rotations.request === this.turnRequest) Rotations.stop();
        this.turnRequest = null;
        this.nextTurnAt = null;
    }

    updateTurn(now) {
        const range = this.turnRange.value;
        if (!this.lockAngle.enabled || !range) return;
        if (this.nextTurnAt !== null) {
            if (now < this.nextTurnAt || Rotations.active || Client.isInGui()) return;
            const yaw = this.startYaw + randomFloat(-range, range);
            const pitch = randomFloat(Math.max(-90, this.startPitch - range), Math.min(90, this.startPitch + range));
            if (Rotations.lookAtAngles(yaw, pitch)) this.turnRequest = Rotations.request;
        }
        this.nextTurnAt = now + sampleDelay(this.turnInterval.value, 1000);
    }

    hasBite(world, hook) {
        for (const stand of world.getEntitiesOfClass(ArmorStandEntity, hook.getBoundingBox().inflate(2))) {
            if (hook.distanceToSqr(stand) >= 4 || !stand.getName().getString().includes('!!!')) continue;
            if (stand.getId() === this.lastBiteId) return false;
            this.lastBiteId = stand.getId();
            return true;
        }
        this.lastBiteId = null;
        return false;
    }

    inspectHook(world, hook, now, biteStartAt) {
        const target = hook.getHookedIn();
        const bite = now >= biteStartAt && this.hasBite(world, hook);
        if (!bite && isLiveMob(world, target)) {
            // Give the death update at least one tick to arrive, even with zero reaction delay.
            const previousTarget = this.mobHit?.target;
            if (!previousTarget || previousTarget.getId() !== target.getId()) {
                this.mobHit = { target, at: now + Math.max(50, sampleDelay(this.reelDelay.value)) };
            }
            if (now >= this.mobHit.at) this.groundMisses = 0;
            return this.mobHit.at;
        }

        this.mobHit = null;
        if (bite) {
            this.groundMisses = 0;
        } else {
            if (!this.rodCheck.enabled) return null;
            const check = this.getHookCheck(hook.getId());
            if (inLiquid(world, hook)) {
                check.groundTicks = 0;
                check.offPathTicks = 0;
                this.groundMisses = 0;
                return null;
            }
            if (check.offPath(hook, target)) return this.stop('Abnormal fishing hook trajectory');
            check.groundTicks = hook.onGround() ? check.groundTicks + 1 : 0;
            if (check.groundTicks < GROUND_MISS_TICKS) return null;
            if (check.groundTicks === GROUND_MISS_TICKS && ++this.groundMisses > 3) return this.stop('Four casts landed on the ground');
        }
        this.reelAt = now + sampleDelay(this.reelDelay.value);
        return this.reelAt;
    }

    scheduleRecast(now) {
        const extra = Math.random() * 100 < this.extraChance.value ? sampleDelay(this.extraDelay.value) : 0;
        this.castAt = now + rodDelay() + extra;
        this.reelAt = null;
        this.mobHit = null;
    }

    getRodActionAt(world, hook, now) {
        const id = hook?.getId() ?? null;
        if (this.hookId !== id) {
            this.hookId = id;
            if (hook) {
                this.reelAt = null;
                this.castAt = null;
                this.bobberActiveAt = now;
            } else {
                this.check = null;
                if (this.reelAt !== null || isLiveMob(world, this.mobHit?.target)) this.scheduleRecast(now);
            }
            this.mobHit = null;
        }
        this.rodIdleSince ??= now;
        const timeout = this.recastTimeout.value * 1000;
        if (!hook) return this.castAt ?? this.rodIdleSince + timeout;
        if (this.castAt !== null) return this.rodIdleSince + timeout;

        const biteStartAt = this.bobberActiveAt + (this.slugfishMode.enabled ? this.slugfishWaitTime.value * 1000 : 0);
        const timeoutAt = Math.max(biteStartAt, this.rodIdleSince) + timeout;
        return this.reelAt ?? this.inspectHook(world, hook, now, biteStartAt) ?? timeoutAt;
    }

    updatePetSwap(now) {
        const swap = this.petSwap;
        if (now < swap.at) return;
        if (!swap.opened) {
            if (Client.isInGui()) return;
            ChatLib.command('pets');
            swap.opened = true;
            swap.at = now + 250 + rodDelay();
            return;
        }
        if (getGuiName()?.includes('Pets')) clickSlot(swap.slot);
        else if (now - swap.at < 1500) return;
        this.petSwap = null;
    }

    tick() {
        const player = Player.getPlayer();
        const world = World.getWorld();
        if (!player || !world) return;
        const now = Date.now();
        const hook = player.fishing;
        const actionAt = this.getRodActionAt(world, hook, now);
        if (!this.enabled) return;
        this.updateTurn(now);
        if (this.petSwap || Client.isInGui()) {
            // Keep the bite ID consumed so a missed bite cannot fire when the GUI closes.
            this.reelAt = null;
            this.mobHit = null;
            this.rodIdleSince = null;
            if (this.petSwap) this.updatePetSwap(now);
            return;
        }

        if (actionAt == null || now < actionAt) return;
        if (Player.getHeldItem()?.getType()?.getRegistryName() !== 'minecraft:fishing_rod') return;
        Client.rightClick();
        this.rodIdleSince = now;
        if (hook) return this.scheduleRecast(now);

        this.castAt = null;
        if (this.petSwapRecast.enabled) this.petSwap = { at: now + 50 + rodDelay(), slot: this.petSlotRecast.value, opened: false };
    }

    onFailsafeTrigger(event) {
        if (!this.enabled || event.type === 'Player Grief' || event.type === 'Chat Mention') return;
        this.stop(event.reason || event.type);
    }

    stop(reason) {
        this.stopReason = reason;
        this.toggle(false, this.isParentManaged, 'failsafe');
    }

    onEnable() {
        this.startYaw = Player.getYaw();
        this.startPitch = Player.getPitch();
        this.syncAngleLock();
        this.hookId = null;
        this.mobHit = null;
        this.lastBiteId = null;
        this.reelAt = null;
        this.rodIdleSince = null;
        this.castAt = Date.now() + rodDelay();
        this.petSwap = null;
        this.resetChecks();
        this.message('&aEnabled');
        Client.setKey('shift', false);
    }

    onDisable() {
        this.syncAngleLock();
        this.resetChecks();
        this.mobHit = null;
        this.reelAt = null;
        this.rodIdleSince = null;
        this.castAt = null;
        this.petSwap = null;
        this.message(this.stopReason ? `&cDisabled (${this.stopReason})` : '&cDisabled');
        this.stopReason = null;
        Client.setKey('shift', false);
    }
}

new FishingHelper();

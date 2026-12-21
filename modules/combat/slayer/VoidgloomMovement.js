import { Blocks, ClipContext, StainedGlassPaneBlock, Vec3d } from '../../../utils/Constants';
import { FastEtherwarp } from '../../../utils/FastEtherwarp';
import { angleToPlayer } from '../../../utils/Math';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Movement } from '../../../utils/player/Movement';
import { RotationModule } from '../../../utils/player/Rotations';
import { Raytrace, testPointNative } from '../../../utils/Raytrace';
import { BLOCKED, JUMP, jumpArc, MAX_DROP, movementDirections, scanGround, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { pauseMelee } from '../../../utils/slayer/VoidgloomItems';
import { clamp } from '../../../utils/Utils';
import { CombatBot } from '../CombatBot';
import { stopMovement } from './EndMovement';
import { GlyphApproach } from './GlyphApproach';

const ESCAPE_ANGLES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2];
const CROUCHING = net.minecraft.world.entity.Pose.CROUCHING;
const WARP_TIMEOUT_MS = 1500;
const GLYPH_WALK_RESERVE_MS = 800;
const safeStep = (point) => CombatBot.isRoamPositionSafe(point);

function visibleBlock(x, y, z) {
    const eye = Player.getPlayer().getEyePosition();
    return Raytrace.isLineClear(eye.x(), eye.y(), eye.z(), x + 0.5, y + 0.95, z + 0.5, x, y, z);
}

function glyphAim(glyph, eye = { x: Player.getX(), y: Player.getY() + PathManager.getCurrentEtherwarpEyeHeight(), z: Player.getZ() }) {
    const { x, y, z } = glyph;
    // The centre ray can hit the pedestal. Use the same visible face for both validation and clicking.
    const near = [clamp(eye.x, x + 0.06, x + 0.94), y + 0.65, clamp(eye.z, z + 0.06, z + 0.94)];
    const center = [x + 0.5, y + 0.95, z + 0.5];
    const point = [center, near].find((p) => testPointNative(x, y, z, p, eye));
    if (!point) return null;
    const dx = point[0] - eye.x;
    const dy = point[1] - eye.y;
    const dz = point[2] - eye.z;
    if (Math.hypot(dx, dy, dz) > 61) return null;
    return { yaw: Math.atan2(-dx, dz) * (180 / Math.PI), pitch: -Math.atan2(dy, Math.hypot(dx, dz)) * (180 / Math.PI) };
}

export class VoidgloomMovement {
    constructor(config, gear) {
        this.config = config;
        this.gear = gear;
        this.warping = false;
        this.nextRetreatAt = 0;
        this.warpAttempt = null;
        this.retryNear = false;
        this.sightStep = null;
        this.paneExit = null;
    }

    stop() {
        if (this.warping) FastEtherwarp.cancel(false);
        this.warping = false;
        CombatBot.cancelPath();
        this.approach = null;
        this.paneExit = null;
        stopMovement(this.config.sneak);
    }

    canSeeWhileSneaking(boss, point = { x: Player.getX(), y: Player.getY(), z: Player.getZ() }) {
        const player = Player.getPlayer();
        const eye = new Vec3d(point.x, point.y + player.getEyeHeight(CROUCHING), point.z);
        const hit = World.getWorld().clip(new ClipContext(eye, boss.getEyePosition(), ClipContext.Block.COLLIDER, ClipContext.Fluid.NONE, player));
        return String(hit.getType()) === 'MISS';
    }

    meleeAim(box, reach, sneak) {
        const player = Player.getPlayer();
        const eye = sneak ? new Vec3d(player.getX(), player.getY() + player.getEyeHeight(CROUCHING), player.getZ()) : player.getEyePosition();
        if (box.distanceToSqr(eye) > reach * reach) return null;
        const world = World.getWorld();
        const x = clamp(eye.x(), box.minX + 0.06, box.maxX - 0.06);
        const z = clamp(eye.z(), box.minZ + 0.06, box.maxZ - 0.06);
        // The feet and even the eyes can be inside blocks while part of the near face is still exposed.
        for (let y = box.maxY - 0.06; y > box.minY; y -= 0.3) {
            const point = new Vec3d(x, y, z);
            if (eye.distanceTo(point) > reach) continue;
            const hit = world.clip(new ClipContext(eye, point, ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, player));
            if (String(hit.getType()) === 'MISS') return point;
        }
        return null;
    }

    stepIntoView(boss) {
        Client.stopMovement();
        Client.setKey('sprint', false);
        const player = Player.getPlayer();
        if (!player.onGround()) return false;
        const options = movementDirections();
        for (const distance of [0.15, 0.35, 0.65, 1.2]) {
            for (const dir of options) {
                const point = { x: player.getX() + dir.x * distance, y: player.getY(), z: player.getZ() + dir.z * distance };
                if (!this.canSeeWhileSneaking(boss, point)) continue;
                if (stride(player, dir.x, dir.z, distance, 0.65, false, safeStep) !== WALK) continue;
                Movement.setKeysForStraightLine(dir.turn, false, false);
                return true;
            }
        }
        return false;
    }

    approachAfterPathFailure(position) {
        const player = Player.getPlayer();
        Client.setKey('sprint', false);
        Client.setKey('space', false);
        if (!player.onGround()) return;
        const dx = position.x - player.getX();
        const dz = position.z - player.getZ();
        const drop = Math.min(MAX_DROP, player.getY() - position.y);
        const toward = (dir) => dir.x * dx + dir.z * dz;
        const safe = (point) => safeStep(point) && !CombatBot.crossesAvoidPoint(point);
        for (const dir of movementDirections().sort((a, b) => toward(b) - toward(a))) {
            if (toward(dir) < -0.01) break;
            const step = stride(player, dir.x, dir.z, 1.2, 0.65, true, safe);
            if (step === BLOCKED && (drop <= 0.65 || !scanGround(dir, 1.2, safe, drop))) continue;
            Movement.setKeysForStraightLine(dir.turn, false, false);
            Client.setKey('space', step === JUMP);
            return;
        }
        Client.stopMovement();
    }

    stepOffPane(position, bowTarget = null) {
        const player = Player.getPlayer();
        const y = player.getY();
        const height = y - position.y;
        if (!player.onGround()) return false;
        const previous = this.paneExit;
        this.paneExit = null;
        if (height < 0.65) return false;
        // A toe can catch the pedestal for a tick before reaching the checked landing.
        const continuing = previous && player.tickCount < previous.until && y > previous.y && y <= previous.y + MAX_DROP;
        if (!continuing) {
            const block = World.getWorld().getBlockState(player.getOnPos()).getBlock();
            if (!Blocks.GLASS_PANE.equals(block) && !(block instanceof StainedGlassPaneBlock)) return false;
        }

        const dx = player.getX() - position.x;
        const dz = player.getZ() - position.z;
        const cost = (dir) => {
            if (continuing) return -(dir.x * previous.x + dir.z * previous.z);
            const gap = Math.hypot(dx + dir.x * 1.2, dz + dir.z * 1.2);
            return bowTarget ? -gap : Math.abs(gap - 2);
        };
        const drop = continuing ? y - previous.y : Math.min(MAX_DROP, Math.ceil(height));
        let landing;
        const lower = (point, x, z) => {
            if (point.dy > -0.65) return false;
            landing = y + point.dy;
            return !bowTarget || this.canSeeWhileSneaking(bowTarget, { x: player.getX() + x, y: landing, z: player.getZ() + z });
        };
        const step = movementDirections()
            .sort((a, b) => cost(a) - cost(b))
            .find((dir) => scanGround(dir, 1.2, safeStep, drop, lower));
        if (!step) return false;
        this.paneExit = { x: step.x, z: step.z, y: landing, until: continuing ? previous.until : player.tickCount + 12 };
        Client.setKey('sprint', false);
        Movement.setKeysForStraightLine(step.turn, false, false);
        return true;
    }

    shouldStepDown(boss, distanceFlat) {
        const player = Player.getPlayer();
        if (!player.onGround() || distanceFlat <= 2.8 || player.isWithinEntityInteractionRange(boss, 0)) return false;
        const yaw = (Player.getYaw() * Math.PI) / 180;
        const toward = Math.atan2(Player.getX() - boss.getX(), boss.getZ() - Player.getZ());
        const angle = yaw + Math.round((toward - yaw) / (Math.PI / 4)) * (Math.PI / 4);
        const dx = -Math.sin(angle);
        const dz = Math.cos(angle);

        const ahead = player
            .getBoundingBox()
            .move(dx * 0.5, 0, dz * 0.5)
            .setMaxY(Player.getY() + 1.8);
        // Only release sneak when it would stop this stride and there is a safe lower landing.
        if (!World.getWorld().noBlockCollision(player, ahead.expandTowards(0, -player.maxUpStep(), 0))) return false;
        return scanGround({ x: dx, z: dz }, 1.2, safeStep);
    }

    canWarp(now) {
        if (now < this.gear.nextUseAt || !this.gear.canSpend(100, now)) return false;
        const slot = FastEtherwarp.getEtherwarpSlot();
        if (slot < 0) return false;
        const item = Player.getInventory().getStackInSlot(slot);
        if (!item) return false;
        return (item.getLore() || []).some((line) => /ether transmission|etherwarp/i.test(ChatLib.removeFormatting(String(line))));
    }

    warp(point, now, timeout, keepSneak = false, directAim = null) {
        const rotationSpeed =
            this.config.bossRotation.rotationSpeed ?? (CombatBot.overrideRotationSpeed ? CombatBot.combatRotationSpeed : RotationModule.ROTATION_SPEED);
        const turnMs = (angleToPlayer([point.x + 0.5, point.y + 0.95, point.z + 0.5]).distance * 1000) / rotationSpeed;
        const clickDelay = this.config.clickDelay();
        // Leave time for the slot swap, deceleration near the target and the server response.
        if (turnMs + clickDelay + 350 >= timeout) return false;
        this.stop();
        this.gear.pending = null;
        pauseMelee();
        this.warpDeadline = now + timeout;
        this.warping = FastEtherwarp.findPath(point, {
            directAim,
            onClick: () => {
                this.retryNear = false;
            },
            silent: true,
            restoreSlot: false,
            maxRetries: 1,
            keepSneak,
            rotationSpeed,
            clickDelay,
            deadline: this.warpDeadline,
        });
        return this.warping;
    }

    waitingForWarp(now) {
        if (!this.warping) return false;
        if (FastEtherwarp.isPathing() && now < this.warpDeadline) return true;
        this.stop();
        return false;
    }

    retreat(boss, now) {
        if (!this.config.retreat || now < this.nextRetreatAt) return false;
        this.nextRetreatAt = now + 1000;
        if (!this.canWarp(now)) return false;
        const away = Math.atan2(Player.getZ() - boss.z, Player.getX() - boss.x);
        const y = Math.floor(Player.getY()) - 1;
        for (const turn of ESCAPE_ANGLES) {
            const x = Math.floor(boss.x + Math.cos(away + turn) * 7);
            const z = Math.floor(boss.z + Math.sin(away + turn) * 7);
            if (!this.config.boundaryCheck(x, y + 1, z) || !CombatBot.isPositionSafe(x, y + 1, z)) continue;
            if (!PathManager.isValidEtherwarpLanding(x, y, z) || !visibleBlock(x, y, z)) continue;
            if (!Raytrace.isLineClear(x + 0.5, y + 2.5, z + 0.5, boss.x, boss.y + 1.5, boss.z)) continue;
            this.nextRetreatAt = now + 3000;
            return this.warp({ x, y, z }, now, WARP_TIMEOUT_MS, this.config.sneak);
        }
        return false;
    }

    keepDistance(target, distance, minimum) {
        Client.stopMovement();
        if (distance >= minimum || !Player.getPlayer().onGround()) return;
        const dx = Player.getX() - target.x;
        const dz = Player.getZ() - target.z;
        const away = (dir) => dir.x * dx + dir.z * dz;
        const options = movementDirections()
            .filter((dir) => away(dir) >= -0.01)
            .sort((a, b) => away(b) - away(a));
        const step = options.find((dir) => scanGround(dir, 1.6, safeStep, 0.65)) || options.find((dir) => scanGround(dir, 1.6, safeStep));
        if (step) Movement.setKeysForStraightLine(step.turn, false, false);
    }

    stepForGlyphSight(glyph, now) {
        if (this.sightStep?.glyph === glyph && now >= this.sightStep.until) return false;
        const x = Player.getX();
        const z = Player.getZ();
        const eyeY = Player.getY() + PathManager.getCurrentEtherwarpEyeHeight();
        const away = (dir) => dir.x * (x - glyph.x - 0.5) + dir.z * (z - glyph.z - 0.5);
        const visible = (point, dx, dz, distance) => distance < 3 && glyphAim(glyph, { x: x + dx, y: eyeY + point.dy, z: z + dz });
        const step = movementDirections()
            .sort((a, b) => away(b) - away(a))
            .find((dir) => scanGround(dir, 0.8, safeStep, 0.6, visible));
        if (!step) return false;
        if (this.sightStep?.glyph !== glyph) this.sightStep = { glyph, until: now + 800 };
        stopMovement();
        Movement.setKeysForStraightLine(step.turn, false, false);
        return true;
    }

    touchGlyph(glyph, now, radiation) {
        if (this.warping && (radiation || this.warpAttempt !== glyph)) this.stop();
        if (this.waitingForWarp(now)) return;
        const { x, y, z } = glyph;
        const remaining = glyph.deadline - now;
        const player = Player.getPlayer();
        if (this.config.etherwarp && !radiation && remaining > WARP_TIMEOUT_MS && player.onGround()) {
            const gap = Math.hypot(x + 0.5 - Player.getX(), z + 0.5 - Player.getZ());
            const rise = y + 1 - player.getY();
            const blocked = this.approach && this.approach.glyph === glyph && this.approach.isBlocked(now);
            const tooHigh = rise > player.maxUpStep() && (blocked || rise > jumpArc(player, player.getY()).peak);
            const canAttempt = this.warpAttempt !== glyph || (this.retryNear && gap <= 4);
            if (canAttempt && (gap > 4 || tooHigh) && this.canWarp(now) && PathManager.isValidEtherwarpLanding(x, y, z)) {
                if (glyphAim(glyph)) {
                    const timeout = Math.min(WARP_TIMEOUT_MS, remaining - GLYPH_WALK_RESERVE_MS);
                    if (this.warp(glyph, now, timeout, false, glyphAim)) {
                        this.warpAttempt = glyph;
                        this.retryNear = gap > 4;
                        return;
                    }
                } else if (gap <= 4 && tooHigh && this.stepForGlyphSight(glyph, now)) return;
            }
        }
        if (!this.approach || this.approach.glyph !== glyph) this.approach = new GlyphApproach(glyph);
        ensureHeldSlot(this.config.combatSlot);
        this.approach.move(now, this.config.bossRotation);
    }
}

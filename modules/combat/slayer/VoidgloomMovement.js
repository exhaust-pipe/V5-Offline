import { ClipContext, Vec3d } from '../../../utils/Constants';
import { FastEtherwarp } from '../../../utils/FastEtherwarp';
import { angleToPlayer } from '../../../utils/Math';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Movement } from '../../../utils/player/Movement';
import { RotationModule } from '../../../utils/player/Rotations';
import { Raytrace } from '../../../utils/Raytrace';
import { movementDirections, stride, WALK } from '../../../utils/slayer/SlayerMovement';
import { pauseMelee } from '../../../utils/slayer/VoidgloomItems';
import { CombatBot } from '../CombatBot';
import { stopMovement } from './EndMovement';
import { GlyphApproach } from './GlyphApproach';

const ESCAPE_ANGLES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2];
const CROUCHING = net.minecraft.world.entity.Pose.CROUCHING;
const WARP_TIMEOUT_MS = 1500;
const GLYPH_WALK_RESERVE_MS = 800;

function visibleBlock(x, y, z) {
    const eye = Player.getPlayer().getEyePosition();
    return Raytrace.isLineClear(eye.x(), eye.y(), eye.z(), x + 0.5, y + 0.95, z + 0.5, x, y, z);
}

export class VoidgloomMovement {
    constructor(config, gear) {
        this.config = config;
        this.gear = gear;
        this.warping = false;
        this.nextRetreatAt = 0;
        this.warpAttempt = null;
    }

    stop() {
        if (this.warping) FastEtherwarp.cancel(false);
        this.warping = false;
        CombatBot.cancelPath();
        this.approach = null;
        stopMovement(this.config.sneak);
    }

    canSeeWhileSneaking(boss, point = { x: Player.getX(), y: Player.getY(), z: Player.getZ() }) {
        const player = Player.getPlayer();
        const eye = new Vec3d(point.x, point.y + player.getEyeHeight(CROUCHING), point.z);
        const hit = World.getWorld().clip(new ClipContext(eye, boss.getEyePosition(), ClipContext.Block.COLLIDER, ClipContext.Fluid.NONE, player));
        return String(hit.getType()) === 'MISS';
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
                if (stride(player, dir.x, dir.z, distance, 0.65, false, (step) => CombatBot.isRoamPositionSafe(step)) !== WALK) continue;
                Movement.setKeysForStraightLine(dir.turn, false, false);
                return true;
            }
        }
        return false;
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
        return stride(player, dx, dz, 1.2, 3.1, false, (point) => CombatBot.isRoamPositionSafe(point)) === WALK;
    }

    canWarp(now) {
        if (now < this.gear.nextUseAt || !this.gear.canSpend(100, now)) return false;
        const slot = FastEtherwarp.getEtherwarpSlot();
        if (slot < 0) return false;
        const item = Player.getInventory().getStackInSlot(slot);
        if (!item) return false;
        return (item.getLore() || []).some((line) => /ether transmission|etherwarp/i.test(ChatLib.removeFormatting(String(line))));
    }

    warp(point, now, timeout, keepSneak = false) {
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
        if (distance >= minimum || distance < 0.1) return;
        const away = Math.atan2(Player.getZ() - target.z, Player.getX() - target.x);
        const y = Math.floor(Player.getY());
        for (const turn of ESCAPE_ANGLES) {
            const dx = Math.cos(away + turn);
            const dz = Math.sin(away + turn);
            const x = Player.getX() + dx * 1.6;
            const z = Player.getZ() + dz * 1.6;
            if (!this.config.boundaryCheck(x, y, z) || !CombatBot.isPositionSafe(x, y, z)) continue;
            if (!Pathfinder.isWalkColumnValid(Math.floor(x), y - 1, Math.floor(z))) continue;
            if (!Pathfinder.isWalkColumnValid(Math.floor(Player.getX() + dx * 0.8), y - 1, Math.floor(Player.getZ() + dz * 0.8))) continue;
            Movement.setKeysForStraightLineCoords(x, y, z, false, false);
            return;
        }
    }

    touchGlyph(glyph, now, radiation) {
        if (this.warping && (radiation || this.warpAttempt !== glyph)) this.stop();
        if (this.waitingForWarp(now)) return;
        const { x, y, z } = glyph;
        const remaining = glyph.deadline - now;
        if (this.config.etherwarp && !radiation && this.warpAttempt !== glyph && remaining > 1500) {
            const gap = Math.hypot(x + 0.5 - Player.getX(), z + 0.5 - Player.getZ());
            if (gap > 4 && visibleBlock(x, y, z)) {
                this.warpAttempt = glyph;
                const timeout = Math.min(WARP_TIMEOUT_MS, remaining - GLYPH_WALK_RESERVE_MS);
                if (this.canWarp(now) && PathManager.isValidEtherwarpLanding(x, y, z) && this.warp(glyph, now, timeout)) return;
            }
        }
        if (!this.approach || this.approach.glyph !== glyph) this.approach = new GlyphApproach(glyph);
        ensureHeldSlot(this.config.combatSlot);
        this.approach.move(now, this.config.bossRotation);
    }
}

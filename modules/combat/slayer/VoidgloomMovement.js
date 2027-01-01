import { ensureHeldSlot } from '../../../utils/player/Actions';
import { FastEtherwarp } from '../../../utils/FastEtherwarp';
import { angleToPlayer } from '../../../utils/Math';
import { RotationModule } from '../../../utils/player/Rotations';
import { Raytrace, testPointNative } from '../../../utils/Raytrace';
import { currentDeployable } from '../../../utils/slayer/SlayerDeployable';
import { jumpArc, movementDirections, scanGround, setStepKeys } from '../../../utils/slayer/SlayerMovement';
import { pauseMelee } from '../../../utils/slayer/SlayerItems';
import { clamp } from '../../../utils/Utils';
import { CombatBot } from '../CombatBot';
import { stopMovement } from './EndMovement';
import { GlyphApproach } from './GlyphApproach';

const ESCAPE_ANGLES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2];
const WARP_TIMEOUT_MS = 1500;
const GLYPH_WALK_RESERVE_MS = 800;
const safeStep = (point) => CombatBot.terrain.safeStep(point);
const safeLanding = (x, y, z) => {
    const feet = { x: x + 0.5, y: y + 1, z: z + 0.5 };
    return CombatBot.isRoamPositionSafe(feet) && !CombatBot.crossesAvoidPoint(feet, true) && PathManager.isValidEtherwarpLanding(x, y, z);
};

function visibleBlock(x, y, z) {
    const eye = Player.getPlayer().getEyePosition();
    return Raytrace.isLineClear(eye.x(), eye.y(), eye.z(), x + 0.5, y + 0.95, z + 0.5, x, y, z);
}

function warpAim(block, eye = { x: Player.getX(), y: Player.getY() + PathManager.getCurrentEtherwarpEyeHeight(), z: Player.getZ() }) {
    const { x, y, z } = block;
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
    }

    stop() {
        if (this.warping) FastEtherwarp.cancel(false);
        this.warping = false;
        this.approach?.stop();
        CombatBot.cancelPath();
        this.approach = null;
        stopMovement(this.config.sneak);
    }

    canWarp(now) {
        if (now < this.gear.nextUseAt || !this.gear.canSpend(100, now)) return false;
        const slot = FastEtherwarp.getEtherwarpSlot();
        if (slot < 0) return false;
        const item = Player.getInventory().getStackInSlot(slot);
        if (!item) return false;
        return (item.getLore() || []).some((line) => /ether transmission|etherwarp/i.test(ChatLib.removeFormatting(String(line))));
    }

    warp(point, now, timeout, { keepSneak = false, lasers = null } = {}) {
        const rotationSpeed =
            this.config.bossRotation.rotationSpeed ?? (CombatBot.overrideRotationSpeed ? CombatBot.combatRotationSpeed : RotationModule.ROTATION_SPEED);
        const turnMs = (angleToPlayer([point.x + 0.5, point.y + 0.95, point.z + 0.5]).distance * 1000) / rotationSpeed;
        const clickDelay = this.config.clickDelay();
        // Leave time for the slot swap, deceleration near the target and the server response.
        if (turnMs + clickDelay + 350 >= timeout) return false;
        const landing = { x: point.x + 0.5, y: point.y + 1, z: point.z + 0.5 };
        const clickAt = now + turnMs + clickDelay + 150;
        if (lasers && !lasers.canWarpTo(landing, clickAt)) return false;
        this.stop();
        this.gear.pending = null;
        pauseMelee();
        this.warpDeadline = now + timeout;
        this.warpLasers = lasers;
        this.warping = FastEtherwarp.findPath(point, {
            directAim: (goal, scheduledAt) => {
                if (!safeLanding(goal.x, goal.y, goal.z)) return null;
                if (lasers && !lasers.canWarpTo(landing, scheduledAt ?? clickAt)) return null;
                return warpAim(goal);
            },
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
        const area = this.config.deploy && currentDeployable(now);
        let best = null;
        for (const turn of ESCAPE_ANGLES) {
            const x = Math.floor(boss.x + Math.cos(away + turn) * 7);
            const z = Math.floor(boss.z + Math.sin(away + turn) * 7);
            const cost = area ? area.penalty(x + 0.5, y + 1, z + 0.5) + Math.abs(turn) * 0.15 : 0;
            if (best && cost >= best.cost) continue;
            if (!safeLanding(x, y, z) || !warpAim({ x, y, z })) continue;
            if (!Raytrace.isLineClear(x + 0.5, y + 2.5, z + 0.5, boss.x, boss.y + 1.5, boss.z)) continue;
            best = { x, y, z, cost };
            if (!cost) break;
        }
        if (!best) return false;
        this.nextRetreatAt = now + 3000;
        return this.warp(best, now, WARP_TIMEOUT_MS, { keepSneak: this.config.sneak });
    }

    stepForGlyphSight(glyph, now) {
        if (this.sightStep?.glyph === glyph && now >= this.sightStep.until) return false;
        const x = Player.getX();
        const z = Player.getZ();
        const eyeY = Player.getY() + PathManager.getCurrentEtherwarpEyeHeight();
        const away = (dir) => dir.x * (x - glyph.x - 0.5) + dir.z * (z - glyph.z - 0.5);
        const visible = (point, dx, dz, distance) => distance < 3 && warpAim(glyph, { x: x + dx, y: eyeY + point.dy, z: z + dz });
        const step = movementDirections()
            .sort((a, b) => away(b) - away(a))
            .find((dir) => scanGround(dir, 0.8, safeStep, 0.6, visible));
        if (!step) return false;
        if (this.sightStep?.glyph !== glyph) this.sightStep = { glyph, until: now + 800 };
        stopMovement();
        setStepKeys(step.turn);
        return true;
    }

    tryGlyphWarp(glyph, now, lasers, jump) {
        if (this.warping && (this.warpLasers !== lasers || this.warpAttempt !== glyph)) this.stop();
        if (this.waitingForWarp(now)) return true;
        if (lasers && (jump || glyph.committed)) return false;
        const { x, y, z } = glyph;
        const remaining = glyph.deadline - now;
        const player = Player.getPlayer();
        if (this.config.etherwarp && remaining > WARP_TIMEOUT_MS && player.onGround()) {
            const gap = Math.hypot(x + 0.5 - Player.getX(), z + 0.5 - Player.getZ());
            const rise = y + 1 - player.getY();
            const blocked = this.approach && this.approach.glyph === glyph && this.approach.isBlocked(now);
            const tooHigh = rise > player.maxUpStep() && (blocked || rise > jumpArc(player, player.getY()).peak);
            const canAttempt = this.warpAttempt !== glyph || (this.retryNear && gap <= 4);
            if (canAttempt && (gap > 4 || tooHigh) && this.canWarp(now) && safeLanding(x, y, z)) {
                if (warpAim(glyph)) {
                    const timeout = Math.min(WARP_TIMEOUT_MS, remaining - GLYPH_WALK_RESERVE_MS);
                    if (this.warp(glyph, now, timeout, { lasers })) {
                        this.warpAttempt = glyph;
                        this.retryNear = gap > 4;
                        return true;
                    }
                } else if (!lasers && gap <= 4 && tooHigh && this.stepForGlyphSight(glyph, now)) return true;
            }
        }
        return false;
    }

    walkToGlyph(glyph, now) {
        if (this.approach?.glyph !== glyph) {
            this.approach?.stop();
            this.approach = new GlyphApproach(glyph);
        }
        ensureHeldSlot(this.config.combatSlot);
        this.approach.move(now, this.config.bossRotation, visibleBlock(glyph.x, glyph.y, glyph.z));
    }
}

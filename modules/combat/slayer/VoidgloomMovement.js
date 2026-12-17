import { FastEtherwarp } from '../../../utils/FastEtherwarp';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Movement } from '../../../utils/player/Movement';
import { Raytrace } from '../../../utils/Raytrace';
import { pauseMelee } from '../../../utils/slayer/VoidgloomItems';
import { CombatBot } from '../CombatBot';
import { stopMovement } from './EndMovement';
import { GlyphApproach } from './GlyphApproach';

const ESCAPE_ANGLES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2];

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
        stopMovement();
    }

    canWarp(now) {
        if (now < this.gear.nextUseAt || !this.gear.canSpend(100, now)) return false;
        const slot = FastEtherwarp.getEtherwarpSlot();
        if (slot < 0) return false;
        const item = Player.getInventory().getStackInSlot(slot);
        if (!item) return false;
        return (item.getLore() || []).some((line) => /ether transmission|etherwarp/i.test(ChatLib.removeFormatting(String(line))));
    }

    warp(point, now, timeout = 1250) {
        const clickDelay = this.config.clickDelay();
        if (clickDelay + 250 >= timeout) return false;
        this.stop();
        this.gear.pending = null;
        pauseMelee();
        this.warpDeadline = now + timeout;
        this.warping = FastEtherwarp.findPath(point, { silent: true, restoreSlot: false, maxRetries: 1, clickDelay });
        return this.warping;
    }

    waitingForWarp(now) {
        if (!this.warping) return false;
        if (FastEtherwarp.isPathing() && now < this.warpDeadline) return true;
        this.stop();
        ensureHeldSlot(this.config.combatSlot);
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
            return this.warp({ x, y, z }, now);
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
                if (this.canWarp(now) && PathManager.isValidEtherwarpLanding(x, y, z) && this.warp(glyph, now, 700)) return;
            }
        }
        if (!this.approach || this.approach.glyph !== glyph) this.approach = new GlyphApproach(glyph);
        ensureHeldSlot(this.config.combatSlot);
        this.approach.move(now);
    }
}

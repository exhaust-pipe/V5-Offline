import { Chat } from '../../utils/Chat';
import { ServerboundUseItemPacket, ServerboundChatCommandPacket } from '../../utils/Packets';
import PathConfig from '../../utils/pathfinder/PathConfig';
import { Failsafe } from '../Failsafe';
import FailsafeUtils from '../FailsafeUtils';
import { reportCorrection } from '../PlayerCorrection';

let lastRightClickTime = 0;
let lastCommandTime = 0;
let pendingWarpIgnore = false;
let pendingWarpIgnoreTimer = null;

const WARP_IGNORE_RADIUS = 3;
const WARP_IGNORE_RADIUS_SQ = WARP_IGNORE_RADIUS * WARP_IGNORE_RADIUS;
const WARP_IGNORE_TIMEOUT_MS = 3000;
const TELEPORT_TIERS = [
    { threshold: 1, pressure: 5, severity: 'low', color: 65280 },
    { threshold: 2, pressure: 10, severity: 'medium', color: 16776960 },
    { threshold: 3, pressure: 20, severity: 'high', color: 16744448 },
    { threshold: Infinity, pressure: 50, severity: 'very high', color: 16711680 },
];

class TeleportFailsafe extends Failsafe {
    constructor() {
        super();
        this.registerRightClickListener();
    }

    registerRightClickListener() {
        register('packetSent', () => {
            if (!this.isActive()) return;
            lastRightClickTime = Date.now();
        }).setFilteredClass(ServerboundUseItemPacket);

        register('packetSent', (packet) => {
            if (!this.isActive()) return;
            const command = packet.command().toLowerCase();
            if (command.includes('warp')) {
                lastCommandTime = Date.now();
                Chat.messageDebug(`warp command used, awaiting warp-point teleport ignore`, false);
                pendingWarpIgnore = true;
                if (pendingWarpIgnoreTimer) clearTimeout(pendingWarpIgnoreTimer);
                pendingWarpIgnoreTimer = setTimeout(() => {
                    pendingWarpIgnore = false;
                    pendingWarpIgnoreTimer = null;
                }, WARP_IGNORE_TIMEOUT_MS);
            }
        }).setFilteredClass(ServerboundChatCommandPacket);
    }

    shouldIgnoreWarpTeleport(x, y, z) {
        if (!pendingWarpIgnore) return false;

        const isWarpPointTeleport = PathConfig.WARP_POINTS_DATA.some((warpPoint) => {
            const dx = x - warpPoint.x;
            const dy = y - warpPoint.y;
            const dz = z - warpPoint.z;
            return dx * dx + dy * dy + dz * dz <= WARP_IGNORE_RADIUS_SQ;
        });

        if (!isWarpPointTeleport) return false;

        pendingWarpIgnore = false;
        if (pendingWarpIgnoreTimer) {
            clearTimeout(pendingWarpIgnoreTimer);
            pendingWarpIgnoreTimer = null;
        }
        return true;
    }

    _isTeleportItemHeld() {
        const heldItem = Player.getHeldItem()?.getName()?.removeFormatting()?.toLowerCase();
        return !!(heldItem?.includes('aspect of the void') || heldItem?.includes('aspect of the end') || heldItem?.includes('aspect of the leech'));
    }

    _isAlongLookVector({ from, to, distance }) {
        if (distance <= 0.1) return false;
        const yaw = (from.yaw * Math.PI) / 180;
        const pitch = (from.pitch * Math.PI) / 180;
        const horizontal = (to.z - from.z) * Math.cos(yaw) - (to.x - from.x) * Math.sin(yaw);
        return (horizontal * Math.cos(pitch) - (to.y - from.y) * Math.sin(pitch)) / distance > 0.85;
    }

    _shouldDisableTeleport(data) {
        if (this.disabled) return true;

        const now = Date.now();
        const recentClick = data.lastRightClickTime && now - data.lastRightClickTime < 1000;
        const usedItem = recentClick && this._isTeleportItemHeld();
        const recentCommand = data.lastCommandTime && now - data.lastCommandTime < 1000;

        if (!usedItem && !recentCommand) return false;

        if (recentCommand) {
            this._setDisabled(750);
            return true;
        }

        if (usedItem && ((data.yawDiff < 30 && data.pitchDiff < 30) || this._isAlongLookVector(data))) {
            this._setDisabled(500);
            return true;
        }

        return false;
    }

    handleCorrection(correction) {
        if (this.disabled) return;
        const { to, settings } = correction;
        const data = { ...correction, lastRightClickTime, lastCommandTime };
        if (this._shouldDisableTeleport(data) || this.shouldIgnoreWarpTeleport(to.x, to.y, to.z)) return;
        if (to.x === 0 && to.y === 0 && to.z === 0) return this.handleNullPacket(to.x, to.y, to.z);

        const scheduledAt = Date.now();
        setTimeout(() => {
            if (this.disabled || !this.isActive() || scheduledAt < this._disabledUntil || this._shouldDisableTeleport(data)) return;
            this.onTrigger(correction);
        }, this._getReactionDelay(settings));
    }

    handleNullPacket(x, y, z) {
        Chat.messageFailsafe('&c&lNULL PACKET DETECTED, DO NOT REACT!', false);
        FailsafeUtils.reportTrigger({
            type: 'TP',
            reason: `Null teleport packet received at ${x}, ${y}, ${z}.`,
            intensity: 0,
            details: { isNullPacket: true, toX: x, toY: y, toZ: z },
        });
        FailsafeUtils.sendFailsafeEmbed('TP', 'very high - null packet', `You just recieved a null packet to ${x}, ${y}, ${z}!`, 16711680);
    }

    onTrigger(correction) {
        const { from, to, distance: dist } = correction;
        const { x: fX, y: fY, z: fZ } = from;
        const { x: nX, y: nY, z: nZ } = to;
        const { pressure, severity, color } = TELEPORT_TIERS.find((t) => dist < t.threshold);
        const intensity = reportCorrection(correction, pressure, `Server teleported you ${dist.toFixed(1)} blocks.`, {
            isNullPacket: false,
            fromX: fX,
            fromY: fY,
            fromZ: fZ,
            toX: nX,
            toY: nY,
            toZ: nZ,
            distance: dist,
        });
        if (!intensity) return;

        Chat.messageFailsafe(`&l&cTeleport Detected!`, false);
        Chat.messageFailsafe(`&c&lFrom: &r&7${fX.toFixed(2)}&f, &7${fY.toFixed(2)}&f, &7${fZ.toFixed(2)}&f`, false);
        Chat.messageFailsafe(`&c&lTo: &r&7${nX.toFixed(2)}&f, &7${nY.toFixed(2)}&f, &7${nZ.toFixed(2)}&f`, false);
        Chat.messageFailsafe(`&c&lTotal Blocks: &r&7${dist.toFixed(1)} &f| &7Intensity +${intensity}`, true);

        FailsafeUtils.sendFailsafeEmbed(
            'TP',
            severity,
            `**From:** ${fX.toFixed(2)} | ${fY.toFixed(2)} | ${fZ.toFixed(2)}
             **To:** ${nX.toFixed(2)} | ${nY.toFixed(2)} | ${nZ.toFixed(2)}
             **Distance:** ${dist.toFixed(1)} blocks`,
            color
        );
    }
}

export default new TeleportFailsafe();

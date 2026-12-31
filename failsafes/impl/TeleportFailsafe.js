import { MacroState } from '../../utils/MacroState';
import { IS_MC_26_3, System } from '../../utils/Constants';
import { ServerboundUseItemPacket, ServerboundChatCommandPacket } from '../../utils/Packets';
import { registerSkyblockEvent } from '../../utils/SkyblockEvents';
import PathConfig from '../../utils/pathfinder/PathConfig';
import { Failsafe } from '../Failsafe';
import FailsafeUtils from '../FailsafeUtils';
import { reportCorrection } from '../PlayerCorrection';

const WARP_IGNORE_RADIUS_SQ = 9;
const WARP_IGNORE_TIMEOUT_MS = 3000;

class TeleportFailsafe extends Failsafe {
    constructor() {
        super();
        this.reset();
        this.registerRightClickListener();
        for (const name of ['barnteleport', 'plotteleport']) {
            registerSkyblockEvent(name, (event) => {
                const plot = this.plotWarp;
                if (!plot || plot.confirmedAt) return;
                const text = ChatLib.removeFormatting(event.message.getUnformattedText()).trim();
                const match = text.match(/^Teleported you to (?:The (Barn)|Plot\s*(?:-\s*)?(\d+))!?$/i);
                if (match && (match[1] || match[2]).toLowerCase() === plot.target) plot.confirmedAt = System.nanoTime() / 1_000_000;
            });
        }
    }

    reset(temporary = false) {
        super.reset();
        this.plotWarp = null;
        if (temporary) return;
        this.lastCommandTime = -Infinity;
        this.lastTeleportItemUseTime = -Infinity;
    }

    registerRightClickListener() {
        register('packetSent', (packet, event) => {
            if (!this.isActive() || event.isCancelled()) return;
            const hand = IS_MC_26_3 ? packet.hand() : packet.getHand();
            if (this._isTeleportItemHeld(hand)) this.lastTeleportItemUseTime = System.nanoTime() / 1_000_000;
        }).setFilteredClass(ServerboundUseItemPacket);

        register('packetSent', (packet, event) => {
            if (!this.isActive() || event.isCancelled()) return;
            const command = packet.command().toLowerCase();
            if (command.startsWith('warp')) this.lastCommandTime = System.nanoTime() / 1_000_000;
            const plot = command.match(/^tptoplot (barn|\d+)$/);
            if (plot) this.plotWarp = { target: plot[1], sentAt: System.nanoTime() / 1_000_000, confirmedAt: 0 };
        }).setFilteredClass(ServerboundChatCommandPacket);
    }

    isWarpPoint({ x, y, z }) {
        return PathConfig.WARP_POINTS_DATA.some((point) => (x - point.x) ** 2 + (y - point.y) ** 2 + (z - point.z) ** 2 <= WARP_IGNORE_RADIUS_SQ);
    }

    _isTeleportItemHeld(hand) {
        const heldItem = Player.getHeldItem(hand)?.getName()?.removeFormatting()?.toLowerCase();
        return !!(heldItem?.includes('aspect of the void') || heldItem?.includes('aspect of the end') || heldItem?.includes('aspect of the leech'));
    }

    _isAlongLookVector({ from, to, distance }) {
        if (distance <= 0.1) return false;
        const yaw = (from.yaw * Math.PI) / 180;
        const pitch = (from.pitch * Math.PI) / 180;
        const horizontal = (to.z - from.z) * Math.cos(yaw) - (to.x - from.x) * Math.sin(yaw);
        return (horizontal * Math.cos(pitch) - (to.y - from.y) * Math.sin(pitch)) / distance > 0.85;
    }

    _shouldDisableTeleport(correction) {
        const commandAge = correction.receivedAt - this.lastCommandTime;
        if (commandAge >= 0 && commandAge < WARP_IGNORE_TIMEOUT_MS) {
            const arrived = this.isWarpPoint(correction.to);
            if (arrived) this.lastCommandTime = -Infinity;
            if (commandAge < 1000 || arrived) {
                this._setDisabled(750);
                return true;
            }
        }

        const itemUseAge = correction.receivedAt - this.lastTeleportItemUseTime;
        const recentItemUse = itemUseAge >= 0 && itemUseAge < 1000;
        if (recentItemUse && ((correction.yawDiff < 30 && correction.pitchDiff < 30) || this._isAlongLookVector(correction))) {
            this._setDisabled(500);
            return true;
        }

        return false;
    }

    handleCorrection(correction) {
        if (this.disabled) return;
        if (this._shouldDisableTeleport(correction)) return;
        const { from, to, distance, settings } = correction;
        const { x: toX, y: toY, z: toZ } = to;
        if (toX === 0 && toY === 0 && toZ === 0) {
            this.schedule(null, (runs) =>
                FailsafeUtils.reportTrigger({
                    runs,
                    type: 'TP',
                    reason: `Null teleport packet received at ${toX}, ${toY}, ${toZ}. No action required.`,
                    infoOnly: true,
                    details: { isNullPacket: true, toX, toY, toZ },
                })
            );
            return;
        }

        const details = Object.freeze({ isNullPacket: false, fromX: from.x, fromY: from.y, fromZ: from.z, toX, toY, toZ, distance });
        // Portal travel can finish before the delayed report. Check the route while it is still active.
        const runs = MacroState.getFailsafeRuns();
        const expected = new Set();
        const recipients = runs.filter((run) => {
            if (!expected.has(run.parent)) {
                try {
                    // Rhino loses the macro receiver on optional method calls.
                    const isExpectedTeleport = run.module.isExpectedTeleport;
                    if (typeof isExpectedTeleport !== 'function' || !isExpectedTeleport.call(run.module, details)) return true;
                } catch (error) {
                    console.error(`Error in ${run.module.name}.isExpectedTeleport: ${error}`);
                    return true;
                }
            }
            expected.add(run);
            return false;
        });
        const pressure = distance < 1 ? 5 : distance < 2 ? 10 : distance < 3 ? 20 : 50;
        // The confirmation can arrive on either side of the position packet. Pair only the first correction with this command.
        const plot = this.plotWarp;
        const plotCandidate =
            plot && !plot.used && expected.size > 0 && correction.receivedAt >= plot.sentAt && correction.receivedAt - plot.sentAt < WARP_IGNORE_TIMEOUT_MS;
        if (plotCandidate) plot.used = true;
        this.schedule(
            settings,
            (targets) => {
                if (plotCandidate && plot.confirmedAt && Math.abs(plot.confirmedAt - correction.receivedAt) < 500) return;
                reportCorrection(correction, pressure, `Server teleported you ${distance.toFixed(1)} blocks.`, details, targets);
            },
            recipients
        );
    }
}

export default new TeleportFailsafe();

import { chatDebug } from '../../utils/Chat';
import { ClientboundSetEntityMotionPacket } from '../../utils/Packets';
import { Failsafe } from '../Failsafe';
import FailsafeUtils from '../FailsafeUtils';

class VelocityFailsafe extends Failsafe {
    constructor() {
        super();
        this.registerVeloListeners();
    }

    registerVeloListeners() {
        register('packetReceived', (packet, event) => {
            if (event.isCancelled() || !this.isActive() || this.disabled) return;
            const playerMP = Player.asPlayerMP();
            if (!playerMP || packet?.id?.() !== playerMP?.mcValue?.getId()) return;
            this._handleVelocityOnDamageDisabled();
            if (this.disabled) return;

            const x = Math.floor(Player.getX());
            const y = Math.floor(Player.getY()) - 1;
            const z = Math.floor(Player.getZ());
            const blockBelow = World.getBlockAt(x, y, z);
            const blockName = blockBelow?.getType()?.getRegistryName() || '';
            if (this._bypassTrigger(blockName)) return;

            const settings = FailsafeUtils.getFailsafeSettings('Velocity');
            if (!settings.isEnabled) return;

            const movement = packet?.movement?.();
            const vx = movement?.x;
            const vy = movement?.y;
            const vz = movement?.z;
            const speed = Math.hypot(vx, vy, vz);

            if (!Number.isFinite(speed) || this._shouldDisableVelocity(speed, blockName)) return;
            this.schedule(settings, (runs) => {
                if (Player.getPlayer()?.hurtTime > 0) return;
                FailsafeUtils.reportTrigger({
                    runs,
                    type: 'Velocity',
                    reason: `Velocity change detected: ${speed.toFixed(2)}`,
                    intensity: speed < 0.5 ? 10 : speed < 1 ? 20 : speed < 2 ? 50 : 100,
                    details: { speed },
                });
            });
        }).setFilteredClass(ClientboundSetEntityMotionPacket);
    }

    _handleVelocityOnDamageDisabled() {
        const player = Player.getPlayer();
        if (!player) return;

        if (player.hurtTime > 0) {
            this._setDisabled(1000);
        }
    }

    _shouldDisableVelocity(velocity, blockBelow) {
        if (this.disabled) return true;
        if (velocity === undefined) return false;
        const roundedVelocity = Math.round(velocity);

        if (blockBelow && !blockBelow.includes('air') && (roundedVelocity === 1 || roundedVelocity === 0)) {
            chatDebug('disabling fall velocity packet');
            this._setDisabled(1000);
        }

        return this.disabled;
    }

    _bypassTrigger(blockBelowName) {
        const heldItem = Player.getHeldItem()?.getName()?.removeFormatting();
        if (heldItem?.includes('Grappling')) return true;

        return blockBelowName.includes('slime_block');
    }
}

new VelocityFailsafe();

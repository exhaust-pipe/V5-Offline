import { chatFailsafe } from '../../utils/Chat';
import { Failsafe } from '../Failsafe';
import FailsafeUtils from '../FailsafeUtils';
import { reportCorrection } from '../PlayerCorrection';

class RotationFailsafe extends Failsafe {
    handleCorrection(correction) {
        if (this.disabled) return;
        const scheduledAt = Date.now();
        setTimeout(() => {
            if (this.disabled || !this.isActive() || scheduledAt < this._disabledUntil) return;
            this.onTrigger(correction);
        }, this._getReactionDelay(correction.settings));
    }

    onTrigger(correction) {
        const { from, to, yawDiff, pitchDiff } = correction;
        const { yaw: fromYaw, pitch: fromPitch } = from;
        const { yaw: toYaw, pitch: toPitch } = to;
        const totalRotation = yawDiff + pitchDiff;

        const tiers = [
            { limit: 5, pressure: 10, severity: 'low', color: 65280 },
            { limit: 20, pressure: 20, severity: 'medium', color: 16776960 },
            { limit: 40, pressure: 50, severity: 'high', color: 16744448 },
            { limit: Infinity, pressure: 100, severity: 'very high', color: 16711680 },
        ];

        const { pressure, severity, color } = tiers.find((t) => totalRotation < t.limit);
        const intensity = reportCorrection(correction, pressure, `Server rotated you by ${totalRotation.toFixed(2)} degrees.`, {
            fromYaw,
            fromPitch,
            toYaw,
            toPitch,
            yawDiff,
            pitchDiff,
            totalRotation,
        });
        if (!intensity) return;

        chatFailsafe(`&c&lYou were rotated by the server!`, false);
        chatFailsafe(`&c&lFrom: &r&7Yaw ${fromYaw.toFixed(2)} &f| &7Pitch ${fromPitch.toFixed(2)}`, false);
        chatFailsafe(`&c&lTo: &r&7Yaw ${toYaw.toFixed(2)} &f| &7Pitch ${toPitch.toFixed(2)}`, false);
        chatFailsafe(`&c&lTotal Rotation: &r&7${totalRotation.toFixed(2)}° &f| &7Intensity +${intensity}`, true);

        FailsafeUtils.sendFailsafeEmbed(
            'Rotation',
            severity,
            `**From:** Yaw ${fromYaw.toFixed(2)} | Pitch ${fromPitch.toFixed(2)}
            **To:** Yaw ${toYaw.toFixed(2)} | Pitch ${toPitch.toFixed(2)}
            **Total Rotation:** ${totalRotation.toFixed(2)}°`,
            color
        );
    }
}

export default new RotationFailsafe();

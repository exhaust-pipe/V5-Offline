import { Failsafe } from '../Failsafe';
import { consumeExpectedRotation } from '../../utils/player/ExpectedActions';
import { reportCorrection } from '../PlayerCorrection';

class RotationFailsafe extends Failsafe {
    handleCorrection(correction) {
        if (this.disabled || consumeExpectedRotation(correction.to)) return;
        this.schedule(correction.settings, (runs) => {
            const { from, to, yawDiff, pitchDiff } = correction;
            const totalRotation = yawDiff + pitchDiff;
            const pressure = totalRotation < 5 ? 10 : totalRotation < 20 ? 20 : totalRotation < 40 ? 50 : 100;
            reportCorrection(
                correction,
                pressure,
                `Server rotated you by ${totalRotation.toFixed(2)} degrees.`,
                {
                    fromYaw: from.yaw,
                    fromPitch: from.pitch,
                    toYaw: to.yaw,
                    toPitch: to.pitch,
                    yawDiff,
                    pitchDiff,
                    totalRotation,
                },
                runs
            );
        });
    }
}

export default new RotationFailsafe();

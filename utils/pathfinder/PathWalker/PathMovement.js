import { finiteNumber } from '../../Math';
import { setKeysForStraightLineCoords } from '../../player/Movement';
import { onPathTick } from '../PathExecutor';

let forceJumpTicks = 0;
let backupTicks = 0;
let backupCallback = null;
let swimming = false;

onPathTick(() => {
    if (forceJumpTicks > 0) {
        Client.setKey('space', true);
        if (--forceJumpTicks === 0) Client.setKey('space', false);
    }

    if (backupTicks > 0) {
        Client.setKey('w', false);
        Client.setKey('s', true);
        Client.setKey('sprint', false);
        if (--backupTicks === 0) {
            Client.setKey('s', false);
            const callback = backupCallback;
            backupCallback = null;
            callback?.();
        }
    }
});

export function beginMovement(swimTarget = null, inFluid = false) {
    const player = Player.getPlayer();
    if (!player || backupTicks > 0) return;
    if (swimTarget) {
        swimming = true;
        Client.setKey('sprint', false);
        const jump = inFluid || Client.isKeyDown('space');
        setKeysForStraightLineCoords(swimTarget.x, Player.getY(), swimTarget.z, false, false);
        Client.setKey('space', jump);
        return;
    }
    if (swimming) {
        for (const key of ['a', 's', 'd']) Client.setKey(key, false);
        swimming = false;
    }
    if (!player.isSprinting()) Client.setKey('sprint', true);
    Client.setKey('w', true);
}

export const forceJump = (ticks = 4) => (forceJumpTicks = Math.max(0, Math.floor(finiteNumber(ticks))));

export function backup(ticks, onComplete) {
    backupTicks = Math.max(0, ticks | 0);
    backupCallback = onComplete || null;
    if (backupTicks === 0 && backupCallback) {
        const callback = backupCallback;
        backupCallback = null;
        callback();
    }
}

export const isRecovering = () => forceJumpTicks > 0 || backupTicks > 0;

export function stopMovement() {
    swimming = false;
    forceJumpTicks = 0;
    backupTicks = 0;
    backupCallback = null;
    Client.stopMovement();
    for (const key of ['w', 's', 'a', 'd', 'space', 'shift', 'sprint']) Client.setKey(key, false);
}

export const Movement = {
    beginMovement,
    forceJump,
    backup,
    isBackingUp: () => backupTicks > 0,
    isRecovering,
    stopMovement,
};

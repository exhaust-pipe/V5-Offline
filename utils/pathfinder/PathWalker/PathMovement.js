import { finiteNumber } from '../../Math';
import { setKeysForStraightLineCoords } from '../../player/Movement';
import { onPathTick } from '../PathExecutor';

let forceJumpTicks = 0;
let backupTicks = 0;
let backupCallback = null;
let backupTarget = null;
let swimming = false;

onPathTick(() => {
    if (forceJumpTicks > 0) {
        Client.setKey('space', true);
        if (--forceJumpTicks === 0) Client.setKey('space', false);
    }

    if (backupTicks > 0) {
        if (backupTarget) {
            setKeysForStraightLineCoords(backupTarget.x, Player.getY(), backupTarget.z, false, false);
            Client.setKey('space', !!Player.getPlayer()?.isInWater());
            if (Math.hypot(backupTarget.x - Player.getX(), backupTarget.z - Player.getZ()) < 0.3) backupTicks = 1;
        } else {
            Client.setKey('w', false);
            Client.setKey('s', true);
        }
        Client.setKey('sprint', false);
        if (--backupTicks === 0) {
            if (backupTarget) Client.stopMovement();
            else Client.setKey('s', false);
            backupTarget = null;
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

export function backup(ticks, onComplete, target = null) {
    backupTicks = Math.max(0, ticks | 0);
    backupCallback = onComplete || null;
    backupTarget = target;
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
    backupTarget = null;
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

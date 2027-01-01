import { finiteNumber, getAngleDifference } from '../../Math';
import { setKeysForStraightLineCoords } from '../../player/Movement';
import { onPathTick } from '../PathExecutor';

let forceJumpTicks = 0;
let backupTicks = 0;
let backupCallback = null;
let backupTarget = null;
let walkYaw = null;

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
            setWalkKeys(180);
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

function setWalkKeys(yaw, advance = true) {
    const angle = Math.abs(yaw);
    Client.setKey('w', advance && angle < 90);
    Client.setKey('s', advance && angle > 90);
    Client.setKey('a', advance && yaw < 0 && angle < 180);
    Client.setKey('d', advance && yaw > 0 && angle < 180);
}

function routeYaw(player, path, index) {
    if (!path[index]) return 0;
    const x = player.getX() - 0.5;
    const z = player.getZ() - 0.5;
    // In a drop, the closest node in 3D can still be on the ledge behind us.
    const distanceSq = (point) => (point.x - x) ** 2 + (point.z - z) ** 2;
    while (path[index + 1] && distanceSq(path[index + 1]) < distanceSq(path[index])) index++;
    const node = path[index];
    const next = path[index + 1] ?? node;
    let target = next;
    const lookahead = player.onGround() ? 3 : 5;
    for (let i = index + 2; i < path.length && i <= index + lookahead; i++) {
        const ahead = path[i];
        const previous = path[i - 2];
        const ax = ahead.x - target.x;
        const az = ahead.z - target.z;
        if ((target.x - previous.x) * ax + (target.z - previous.z) * az <= 0 || (next.x - node.x) * ax + (next.z - node.z) * az <= 0) break;
        target = ahead;
    }
    const dx = target.x - x;
    const dz = target.z - z;
    if (Math.hypot(dx, dz) < 0.1) return 0;
    const yaw = getAngleDifference(player.getYRot(), Math.atan2(-dx, dz) * (180 / Math.PI));
    const stepX = target.x - node.x;
    const stepZ = target.z - node.z;
    const length = Math.hypot(stepX, stepZ);
    const lateral = length > 0 ? Math.abs(stepX * dz - stepZ * dx) / length : Math.hypot(dx, dz);
    // Let the camera steer gentle bends until we drift off the line or hit a wall.
    if (!player.horizontalCollision && lateral < (walkYaw ? 0.4 : 1.15) && Math.abs(yaw) <= (walkYaw ? 32 : 50)) return 0;
    return yaw;
}

export function beginMovement(inFluid = false, advance = true, path = null, index = -1) {
    const player = Player.getPlayer();
    if (!player || backupTicks > 0) return;
    if (!path || !advance) walkYaw = null;
    else {
        const yaw = routeYaw(player, path, index);
        if (walkYaw === null || Math.abs(getAngleDifference(walkYaw, yaw)) > 27.5) walkYaw = Math.round(yaw / 45) * 45;
    }
    const direction = walkYaw ?? 0;
    setWalkKeys(direction, advance);
    Client.setKey('sprint', advance && !inFluid && Math.abs(direction) < 90);
}

export const forceJump = (ticks = 4) => (forceJumpTicks = Math.max(0, Math.floor(finiteNumber(ticks))));

export function backup(ticks, onComplete, target = null) {
    walkYaw = null;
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
    walkYaw = null;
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

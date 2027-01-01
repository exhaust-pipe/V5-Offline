import { getAngleDifference } from '../Math';
import { playerIsCollided } from '../Utils';

let lastActionTime = Date.now();

export function walkTurn(yaw, previous = null) {
    if (previous !== null && Math.abs(getAngleDifference(previous, yaw)) <= 27.5) return previous;
    const turn = Math.round(yaw / 45) * 45;
    return turn === -180 ? 180 : turn;
}

export function setWalkKeys(turn, sprint = false) {
    const angle = Math.abs(turn);
    const forward = turn !== null && angle < 90;
    Client.setKey('w', forward);
    Client.setKey('s', angle > 90);
    Client.setKey('a', turn < 0 && angle < 180);
    Client.setKey('d', turn > 0 && angle < 180);
    Client.setKey('sprint', sprint && forward);
}

export function setKeysBasedOnYaw(yaw, shouldJump) {
    if (Client.isInGui() && !Client.isInChat()) {
        Client.stopMovement();
        return;
    }

    Client.setKey('w', yaw > -50 && yaw < 50);
    Client.setKey('a', yaw > -135.5 && yaw < -7);
    Client.setKey('d', yaw > 7 && yaw < 135.5);
    Client.setKey('s', yaw > 135.5 || yaw < -135.5);

    const motionScale = Math.abs(Player.getMotionX()) + Math.abs(Player.getMotionZ());
    const jump = shouldJump && motionScale < 0.04 && Date.now() - lastActionTime > 500 && playerIsCollided();
    Client.setKey('space', jump);
    if (jump) lastActionTime = Date.now();
}

export function setKeysForStraightLine(yaw, shouldJump, ignoreBottomSlab) {
    Client.stopMovement();
    if (Client.isInGui() && !Client.isInChat()) return;

    const quadrants = [
        { min: -22.5, max: 22.5, keys: ['w'] },
        { min: -67.5, max: -22.5, keys: ['w', 'a'] },
        { min: -112.5, max: -67.5, keys: ['a'] },
        { min: -157.5, max: -112.5, keys: ['a', 's'] },
        { min: -180, max: -157.5, keys: ['s'] },
        { min: 157.5, max: 180, keys: ['s'] },
        { min: 22.5, max: 67.5, keys: ['w', 'd'] },
        { min: 67.5, max: 112.5, keys: ['d'] },
        { min: 112.5, max: 157.5, keys: ['s', 'd'] },
    ];

    for (let i = 0; i < quadrants.length; i++) {
        const quadrant = quadrants[i];
        const { min, max, keys } = quadrant;
        if (yaw >= min && yaw <= max) {
            keys.forEach((key) => Client.setKey(key, true));
            break;
        }
    }

    Client.setKey('space', !!shouldJump && playerIsCollided(!!ignoreBottomSlab));
}

export function setKeysForStraightLineCoords(x, y, z, shouldJump, ignoreBottomSlab) {
    if (Client.isInGui() && !Client.isInChat()) return;

    const dx = x - Player.getX();
    const dz = z - Player.getZ();
    let angle = -(Math.atan2(dx, dz) * (180 / Math.PI)) - Player.getYaw();

    while (angle < -180) angle += 360;
    while (angle > 180) angle -= 360;

    setKeysForStraightLine(angle, shouldJump, ignoreBottomSlab);
}

export const Movement = {
    setKeysBasedOnYaw,
    setKeysForStraightLine,
    setKeysForStraightLineCoords,
};

import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { Movement } from '../../../utils/player/Movement';
import { Rotations } from '../../../utils/player/Rotations';

export function stopMovement(keepSneak = false) {
    Client.stopMovement();
    Client.setKey('sprint', false);
    if (!keepSneak) Client.setKey('shift', false);
    Rotations.stop();
}

export function walkToCenter(x, z, jump, rotation) {
    const player = Player.getPlayer();
    const dx = x - Player.getX();
    const dz = z - Player.getZ();
    const distance = Math.hypot(dx, dz);
    if (distance <= 0.18) return stopMovement();

    // Account for momentum before releasing the keys, especially at high SkyBlock speeds.
    const grounded = player.onGround();
    const ticks = grounded ? 2.2 : 3;
    const driftX = Player.getMotionX() * ticks;
    const driftZ = Player.getMotionZ() * ticks;
    const closing = (dx * driftX + dz * driftZ) / distance;
    if (!jump && closing >= distance - 0.12) return stopMovement();

    if (distance > 1) Rotations.lookAtVector([x, Player.getY() + 1.3, z], rotation);
    else Rotations.stop();
    // Sneaking over a gap would prevent stepping down into the portal.
    const fineStep = grounded && distance < 0.85 && !jump && Pathfinder.isWalkColumnValid(Math.floor(x), Math.floor(Player.getY()) - 1, Math.floor(z));
    Client.setKey('shift', fineStep);
    Client.setKey('sprint', distance > 3);
    Movement.setKeysForStraightLineCoords(jump ? x : x - driftX, Player.getY(), jump ? z : z - driftZ, false, false);
    Client.setKey('space', grounded && (jump ?? player.horizontalCollision));
}

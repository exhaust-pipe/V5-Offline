import { BP, Direction, Vec3d } from './Constants';
import { setGhostBlock } from './MiningUtils';
import { createSwingPacket, ServerboundPlayerActionPacket, ServerboundPlayerActionPacket$Action } from './Packets';

const MAX_REACH_DISTANCE = 6;
const MIN_NUKE_INTERVAL = 50;
const SWING_DELAY = 10;

export const nukeQueue = [];
let lastNukeTime = Date.now();
let tickCounter = 0;
let swingGuard = null;
let delay = 0;
let nukeTick;
let vanillaBreak = null;
let worldGeneration = 0;

const syncNukeTick = () => {
    const active = nukeQueue.length > 0 || tickCounter > 0 || vanillaBreak;
    if (active && !nukeTick.isRegistered()) nukeTick.register();
    else if (!active && nukeTick.isRegistered()) nukeTick.unregister();
};

export const createBlockPosition = (coords) => new BP(Math.floor(coords[0]), Math.floor(coords[1]), Math.floor(coords[2]));

const getFaceCenterPosition = (blockPos, face) =>
    new Vec3d(blockPos.getX() + 0.5 + face.getStepX() * 0.5, blockPos.getY() + 0.5 + face.getStepY() * 0.5, blockPos.getZ() + 0.5 + face.getStepZ() * 0.5);

export function closestDirection(blockPos) {
    const eye = Player.getPlayer()?.getEyePosition();
    if (!eye) return Direction.UP;
    let closest = Direction.UP;
    let closestDistance = Infinity;
    for (const face of [Direction.UP, Direction.DOWN, Direction.NORTH, Direction.SOUTH, Direction.EAST, Direction.WEST]) {
        const distance = eye.distanceTo(getFaceCenterPosition(blockPos, face));
        if (distance < closestDistance) {
            closestDistance = distance;
            closest = face;
        }
    }
    return closest;
}

export function isBlockInRange(blockPos, maxDistance = MAX_REACH_DISTANCE) {
    const eye = Player.getPlayer()?.getEyePosition();
    if (!eye) return false;
    const x = Math.max(blockPos[0], Math.min(eye.x(), blockPos[0] + 1));
    const y = Math.max(blockPos[1], Math.min(eye.y(), blockPos[1] + 1));
    const z = Math.max(blockPos[2], Math.min(eye.z(), blockPos[2] + 1));
    return Math.hypot(eye.x() - x, eye.y() - y, eye.z() - z) <= maxDistance;
}

export function sendBreakPackets(blockPos, facing) {
    Client.sendSequencedPacket(
        (sequence) => new ServerboundPlayerActionPacket(ServerboundPlayerActionPacket$Action.START_DESTROY_BLOCK, blockPos, facing, sequence)
    );
    Client.sendPacket(createSwingPacket());
}

export const queueNuke = (blockPos, ticks, guard = null) => {
    const count = nukeQueue.push([blockPos, ticks, guard]);
    syncNukeTick();
    return count;
};

export const queueVanillaNuke = (blockPos, reach = MAX_REACH_DISTANCE, guard = null) => {
    if (!World.isLoaded() || !Player.getPlayer() || Client.isInGui() || isVanillaNukeActive()) return nukeQueue.length;
    const count = nukeQueue.push({ blockPos, reach, vanilla: true, guard });
    syncNukeTick();
    return count;
};

export const isVanillaNukeActive = () => vanillaBreak !== null || nukeQueue.some((action) => action?.vanilla);

export function cancelVanillaNuke(sendAbort = true) {
    for (let i = nukeQueue.length - 1; i >= 0; i--) {
        if (nukeQueue[i]?.vanilla) nukeQueue.splice(i, 1);
    }
    const current = vanillaBreak;
    vanillaBreak = null;
    syncNukeTick();
    if (current && sendAbort && World.isLoaded() && Player.getPlayer()) {
        Client.sendSequencedPacket(
            (sequence) =>
                new ServerboundPlayerActionPacket(
                    ServerboundPlayerActionPacket$Action.ABORT_DESTROY_BLOCK,
                    current.position,
                    closestDirection(current.position),
                    sequence
                )
        );
    }
}

const stopVanillaBreak = ({ position }) => {
    Client.sendSequencedPacket(
        (sequence) => new ServerboundPlayerActionPacket(ServerboundPlayerActionPacket$Action.STOP_DESTROY_BLOCK, position, closestDirection(position), sequence)
    );
    setGhostBlock(position);
};

const getVanillaBreakProgress = (position) => {
    const world = World.getWorld();
    const player = Player.getPlayer();
    return world && player ? world.getBlockState(position)?.getDestroyProgress(player, world, position) || 0 : 0;
};

const updateDelay = (ticks) => {
    if (Date.now() - lastNukeTime <= MIN_NUKE_INTERVAL + ticks * 50 && ticks !== 1 && delay < MIN_NUKE_INTERVAL) return;
    delay = 0;
};

export function nuke(blockPos, ticks = 1) {
    if (!isBlockInRange(blockPos)) return;
    updateDelay(ticks);
    lastNukeTime = Date.now();
    swingGuard = null;
    tickCounter = ticks;
    syncNukeTick();
    const generation = worldGeneration;
    setTimeout(() => {
        if (generation !== worldGeneration || !World.isLoaded() || !Player.getPlayer()) return;
        const position = createBlockPosition(blockPos);
        Client.sendSequencedPacket(
            (sequence) =>
                new ServerboundPlayerActionPacket(ServerboundPlayerActionPacket$Action.START_DESTROY_BLOCK, position, closestDirection(position), sequence)
        );
    }, delay);
    delay += SWING_DELAY;
}

nukeTick = register('tick', () => {
    if (!World.isLoaded() || !Player.getPlayer()) {
        nukeQueue.length = 0;
        tickCounter = 0;
        swingGuard = null;
        cancelVanillaNuke(false);
        return;
    }
    if (Client.isInGui() || Client.getMinecraft().options.keyAttack?.isDown() || (vanillaBreak?.guard && !vanillaBreak.guard.ready())) cancelVanillaNuke();
    if (vanillaBreak) {
        const state = World.getWorld().getBlockState(vanillaBreak.position);
        const progress = getVanillaBreakProgress(vanillaBreak.position);
        if (!isBlockInRange(vanillaBreak.blockPos, vanillaBreak.reach) || !state.equals(vanillaBreak.state) || progress <= 0) {
            cancelVanillaNuke();
        } else if (vanillaBreak.guard && !vanillaBreak.guard.attempt(1 / progress)) {
            cancelVanillaNuke();
        } else {
            vanillaBreak.progress += progress;
            if (vanillaBreak.progress >= 1) {
                stopVanillaBreak(vanillaBreak);
                vanillaBreak = null;
            }
            Client.sendPacket(createSwingPacket());
        }
    } else if (nukeQueue.length) {
        const action = nukeQueue.pop();
        nukeQueue.length = 0;
        const blockPos = action?.vanilla ? action.blockPos : action?.[0];
        const reach = action?.vanilla ? action.reach : MAX_REACH_DISTANCE;
        if (blockPos && isBlockInRange(blockPos, reach)) {
            const position = createBlockPosition(blockPos);
            const facing = closestDirection(position);
            const breakProgress = action.vanilla ? getVanillaBreakProgress(position) : 0;
            const guard = action.vanilla ? action.guard : action[2];
            if ((!action.vanilla || breakProgress > 0) && (!guard || (guard.ready() && guard.attempt(action.vanilla ? 1 / breakProgress : 0)))) {
                sendBreakPackets(position, facing);
                if (action.vanilla) vanillaBreak = { position, blockPos, reach, state: World.getWorld().getBlockState(position), progress: 0, guard };
                else {
                    tickCounter = action[1];
                    swingGuard = guard;
                }
            }
        }
    } else if (tickCounter > 0) {
        if (swingGuard && !swingGuard.ready()) tickCounter = 0;
        else {
            tickCounter--;
            Client.sendPacket(createSwingPacket());
        }
        if (tickCounter <= 0) swingGuard = null;
    }
    syncNukeTick();
}).unregister();

for (const event of ['worldUnload', 'gameUnload']) {
    register(event, () => {
        worldGeneration++;
        swingGuard = null;
        nukeQueue.length = 0;
        tickCounter = 0;
        delay = 0;
        cancelVanillaNuke(false);
    });
}

export const NukerUtils = {
    queueVanillaNuke,
    isVanillaNukeActive,
    cancelVanillaNuke,
    nukeQueue,
    nukeQueueAdd: queueNuke,
    queueNuke,
    nuke,
    isBlockInRange,
    createBlockPosition,
    closestDirection,
    getFaceCenterPosition,
    sendBreakPackets,
};

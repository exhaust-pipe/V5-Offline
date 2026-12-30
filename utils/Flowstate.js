import { guardWorldCallback } from './ScheduleTask';
import { chat } from './Chat';
import { Blocks } from './Constants';
import { ClientboundBlockUpdatePacket } from './Packets';

let countdown = 0;
let multiplier = 1;
let blocksBroken = 0;
let isMax = false;
let pendingBlock = null;

register('playerInteract', (action, target) => {
    if (String(action) !== 'AttackBlock' || !(target instanceof Block)) return;
    pendingBlock = null;
    if (Blocks.BEDROCK.equals(target.getType().toMC())) return;

    // getLore can trigger font rendering in other mods, so read the tool here on the client thread.
    const heldItem = Player.getHeldItem();
    if (!heldItem) return;
    const match = heldItem
        .getLore()
        .map((line) => ChatLib.removeFormatting(String(line)))
        .join(' ')
        .match(/flowstate\s*(i{1,3})/i);
    if (match) pendingBlock = { pos: target.getPos().toMC(), bonus: match[1].length };
});

register('worldUnload', () => {
    pendingBlock = null;
});

register('packetReceived', (packet) => {
    const block = pendingBlock;
    if (!block || !block.pos.equals(packet.getPos())) return;
    const state = packet.getBlockState();
    if (!state.isAir() && !Blocks.BEDROCK.equals(state.getBlock())) return;
    Client.scheduleTask(guardWorldCallback(() => recordBreak(block)));
}).setFilteredClass(ClientboundBlockUpdatePacket);

function recordBreak(block) {
    if (block.counted) return;
    block.counted = true;
    if (pendingBlock === block) pendingBlock = null;
    blocksBroken += block.bonus;
    countdown = 10;
    if (isMax || blocksBroken <= 100 * multiplier) return;
    if (multiplier === 6) {
        isMax = true;
        chat('Reached max Flowstate!');
        return;
    }
    multiplier++;
    chat(`Current Flowstate: ${Math.floor(blocksBroken / 100) * 100}`);
}

register('step', () => {
    if (countdown === 0) {
        if (blocksBroken > 100) chat(`Flowstate lost at ${blocksBroken} blocks`);
        isMax = false;
        multiplier = 1;
        blocksBroken = 0;
    } else {
        countdown--;
    }
    if (isMax) blocksBroken = 600;
}).setFps(1);

export const getCurrentFlowstate = () => Math.min(600, blocksBroken);
export const Flowstate = { CurrentFlowstate: getCurrentFlowstate };

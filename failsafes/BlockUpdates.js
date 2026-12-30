import { ClientboundBlockUpdatePacket, ClientboundSectionBlocksUpdatePacket } from '../utils/Packets';

export function observeBlockUpdates(owner, getWindow, confirm) {
    // Packets arrive off-thread. Only the client may read or mutate the current set of attacked blocks.
    const receive = (packet, event) => {
        const window = getWindow();
        const run = owner.failsafeRun;
        if (!window || !run || event.isCancelled()) return;
        Client.scheduleTask(() => {
            if (owner.failsafeRun !== run || getWindow() !== window) return;
            if (packet instanceof ClientboundBlockUpdatePacket) confirm(packet.getPos(), packet.getBlockState());
            else
                packet.runUpdates((pos, state) => {
                    if (getWindow() === window) confirm(pos, state);
                });
        });
    };
    owner.on('packetReceived', receive).setFilteredClasses([ClientboundBlockUpdatePacket, ClientboundSectionBlocksUpdatePacket]);
}

import { ClientboundSetHeldSlotPacket } from '../../utils/Packets';
import { matchingSelection } from '../../utils/player/ExpectedActions';
import { Failsafe } from '../Failsafe';
import FailsafeUtils from '../FailsafeUtils';

class SlotChangeFailsafe extends Failsafe {
    constructor() {
        super();
        register('packetReceived', (packet, event) => {
            if (!this.isActive() || this.disabled || event.isCancelled()) return;
            const settings = FailsafeUtils.getFailsafeSettings('Slot Change');
            if (!settings.isEnabled) return;
            const from = Player.getHeldItemIndex();
            const to = packet.slot();
            if (from === to) return;
            const recovered = matchingSelection(from, to);
            this.schedule(settings, (runs) => {
                if (recovered) {
                    const current = Player.getHeldItemIndex();
                    runs = runs.filter((run) => !recovered(run, current));
                }
                if (!runs.length) return;
                const fromSlot = from + 1;
                const toSlot = to + 1;
                FailsafeUtils.reportTrigger({
                    runs,
                    type: 'Slot Change',
                    reason: `Slot changed from ${fromSlot} to ${toSlot}!`,
                    intensity: 50,
                    details: { fromSlot, toSlot },
                });
            });
        }).setFilteredClass(ClientboundSetHeldSlotPacket);
    }
}

new SlotChangeFailsafe();

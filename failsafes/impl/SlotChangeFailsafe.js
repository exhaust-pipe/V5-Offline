import { ClientboundSetHeldSlotPacket } from '../../utils/Packets';
import { Failsafe } from '../Failsafe';
import FailsafeUtils from '../FailsafeUtils';

class SlotChangeFailsafe extends Failsafe {
    constructor() {
        super();
        register('packetReceived', (packet, event) => {
            if (!this.isActive() || this.disabled || event.isCancelled()) return;
            const settings = FailsafeUtils.getFailsafeSettings('Slot Change');
            if (!settings.isEnabled) return;
            const fromSlot = Player.getHeldItemIndex() + 1;
            const toSlot = packet.slot() + 1;
            if (fromSlot === toSlot) return;
            this.schedule(settings, (runs) =>
                FailsafeUtils.reportTrigger({
                    runs,
                    type: 'Slot Change',
                    reason: `Slot changed from ${fromSlot} to ${toSlot}!`,
                    intensity: 50,
                    details: { fromSlot, toSlot },
                })
            );
        }).setFilteredClass(ClientboundSetHeldSlotPacket);
    }
}

new SlotChangeFailsafe();

import { isFailsafeMacroRunning, subscribe } from '../utils/MacroState';
import { ClientboundPlayerPositionPacket, ClientboundPlayerRotationPacket } from '../utils/Packets';
import { registerSkyblockEvent } from '../utils/SkyblockEvents';
import FailsafeUtils from './FailsafeUtils';
import { readPlayerCorrection } from './PlayerCorrection';
import { recordDeath } from './RunChecks';
import './impl/ChatMentionFailsafe';
import './impl/PlayerGriefFailsafe';
import RotationFailsafe from './impl/RotationFailsafe';
import './impl/SlotChangeFailsafe';
import TeleportFailsafe from './impl/TeleportFailsafe';
import './impl/VelocityFailsafe';

subscribe(() => {
    if (!isFailsafeMacroRunning()) FailsafeUtils.resetIntensity();
});

registerSkyblockEvent('death', () => {
    if (isFailsafeMacroRunning()) recordDeath(Date.now());
});

register('packetReceived', (packet, event) => {
    if (!isFailsafeMacroRunning() || event.isCancelled()) return;
    const correction = readPlayerCorrection(packet);
    if (!correction) return;
    if (correction.type === 'TP') TeleportFailsafe.handleCorrection(correction);
    else RotationFailsafe.handleCorrection(correction);
}).setFilteredClasses([ClientboundPlayerPositionPacket, ClientboundPlayerRotationPacket]);

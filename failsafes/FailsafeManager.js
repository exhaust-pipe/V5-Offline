import { isFailsafeMacroRunning } from '../utils/MacroState';
import { ClientboundPlayerPositionPacket, ClientboundPlayerRotationPacket } from '../utils/Packets';
import { readPlayerCorrection } from './PlayerCorrection';
import './impl/ChatMentionFailsafe';
import './impl/PlayerGriefFailsafe';
import RotationFailsafe from './impl/RotationFailsafe';
import './impl/SlotChangeFailsafe';
import TeleportFailsafe from './impl/TeleportFailsafe';
import './impl/VelocityFailsafe';

register('packetReceived', (packet, event) => {
    if (!isFailsafeMacroRunning() || event.isCancelled()) return;
    const correction = readPlayerCorrection(packet);
    if (!correction) return;
    if (correction.type === 'TP') TeleportFailsafe.handleCorrection(correction);
    else RotationFailsafe.handleCorrection(correction);
}).setFilteredClasses([ClientboundPlayerPositionPacket, ClientboundPlayerRotationPacket]);

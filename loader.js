Config.setAutoUpdateModules(false);

/* COMMANDS */
import { registerV5Commands } from './utils/V5Commands';

/* GUI */
import './gui/GUI';

/* CORE */
import './utils/Config';
import { IS_MC_26_3 } from './utils/Constants';
import { ServerboundCommandSuggestionPacket } from './utils/Packets';

register('packetSent', (packet, event) => {
    if ((IS_MC_26_3 ? packet.command() : packet.getCommand()).toLowerCase().startsWith('/v5')) cancel(event);
}).setFilteredClass(ServerboundCommandSuggestionPacket);

/* Utils */
import { MacroState } from './utils/MacroState';
import './modules/other/MacroScheduler';
import './modules/other/MacroControllers';
import './utils/pathfinder/PathFinder';
import './utils/FastEtherwarp';
import './utils/Misc';
import './utils/SkyblockItemUtil';
import './failsafes/FailsafeManager';
import './utils/SkyblockEvents';

/* Modules */
import './modules/loader';
import './utils/UserScripts';
import './utils/DeveloperModeState';
import './gui/SettingsCleanup';
import './gui/SettingsRestore';

import { loadSettings } from './gui/GuiSave';
registerV5Commands();
MacroState.setupLastMacroToggleKey();
loadSettings(true);

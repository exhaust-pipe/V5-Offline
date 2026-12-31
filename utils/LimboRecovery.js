import { sendCommand } from './player/Actions';
import { Chat } from './Chat';
import { GameState } from './GameState';
import { MacroState } from './MacroState';
import { ScheduleTask } from './ScheduleTask';
import { registerSkyblockEvent } from './SkyblockEvents';
import { Utils } from './Utils';

let recovery = null;

export function cancelLimboRecovery(module) {
    if (!recovery || !recovery.delete(module)) return false;
    if (!recovery.size) recovery = null;
    return true;
}

GameState.subscribe(({ state, cause }) => {
    if (state === 'DISCONNECTED' || (state === 'CONNECTING' && cause !== 'transfer')) recovery = null;
});

MacroState.subscribe(({ module, enabled, context }) => {
    if (!recovery || !module.isMacro || module.isParentManaged) return;
    if (context === 'failsafe' || (enabled && context !== 'limbo')) recovery = null;
});

registerSkyblockEvent('limbo', () => {
    const pending = new Map();
    for (const name of MacroState.getEnabledMacros()) {
        const module = MacroState.getModule(name);
        if (!module?.enabled || module.isParentManaged || !module.recoverFromLimbo) continue;
        module.toggle(false, false, 'limbo');
        pending.set(module, MacroState.getLastDisableMeta(name));
    }
    if (!pending.size) return;
    recovery = pending;
    Chat.message('&cIn Limbo. Toggle a stopped macro to cancel its recovery.');

    function ready() {
        if (recovery !== pending) return false;
        for (const [module, meta] of pending) {
            if (module.enabled || MacroState.getLastDisableMeta(module.name) !== meta) pending.delete(module);
        }
        if (!pending.size) {
            recovery = null;
            return false;
        }
        if (GameState.current.state === 'PLAYING' && World.isLoaded() && Player.getPlayer()) return true;
        recovery = null;
        Chat.message('&cLimbo recovery cancelled. World unavailable.');
        return false;
    }

    ScheduleTask(Utils.randomInt(100, 200), () => {
        if (!ready()) return;
        if (!Utils.isSkyblock()) sendCommand('leave');
        ScheduleTask(Utils.randomInt(1000, 1200), () => {
            if (!ready()) return;
            if (!Utils.isSkyblock()) sendCommand('play skyblock');
            ScheduleTask(200, () => {
                if (!ready()) return;
                recovery = null;
                if (!Utils.isSkyblock()) return Chat.message('&cLimbo recovery cancelled. SkyBlock unavailable.');
                for (const [module, meta] of pending) {
                    if (!module.enabled && MacroState.getLastDisableMeta(module.name) === meta) module.toggle(true, false, 'limbo');
                }
            });
        });
    });
});

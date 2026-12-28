import { chat } from '../utils/Chat';
import { backupFolders, canSaveSettingsFile, readSettingsFile, saveCleanedSettings } from '../utils/SettingsFiles';
import { clearConfigCache } from '../utils/Utils';
import { v5Command } from '../utils/V5Commands';
import { getAutoSlayerKeyMigration, getComponentSettings } from './GuiSave';

let pending = null;

function isOptionalSetting(group, key, values) {
    if (group === 'GIF Overlay') return key === 'Active GIFs' || key === 'No GIFs Found';
    if (group === 'Macro Controllers') return key === 'Pause Mod Overlays';
    return group === 'Failsafes' && key.endsWith(' Failsafe') && !Array.isArray(values['Enabled Failsafes']);
}

function pruneSettings(settings, includeInactive) {
    const current = getComponentSettings();
    const removed = [];
    if (!Object.keys(current).length) throw new Error('No settings registered.');
    let inactive = 0;
    Object.keys(settings).forEach((group) => {
        const values = settings[group];
        const registered = current[group];
        if (!registered) {
            if (group === 'Auto Slayer') {
                // Migration first populates the GUI. Its replacements only reach disk when the GUI closes.
                if (!['Zombie', 'Wolf', 'Spider', 'Enderman'].every((name) => settings[`Auto ${name} Slayer`])) return;
                if (getAutoSlayerKeyMigration(values) || !canSaveSettingsFile('keybinds.json')) return;
            } else if (!includeInactive) {
                inactive++;
                return;
            }
            delete settings[group];
            removed.push([group, null]);
            return;
        }

        const keys = Object.keys(values).filter((key) => !(key in registered) && !isOptionalSetting(group, key, values));
        if (!keys.length) return;
        keys.forEach((key) => delete values[key]);
        if (!Object.keys(values).length) delete settings[group];
        removed.push([group, keys]);
    });
    return { removed, inactive };
}

function cleanSettings(includeInactive, confirm) {
    const previous = pending;
    pending = null;
    if (!canSaveSettingsFile('config.json')) return chat('&cSettings are read-only. Fix the loading error and run /ct load.');

    const command = includeInactive ? '/v5 config clean all' : '/v5 config clean';
    try {
        const settings = readSettingsFile('config.json');
        const original = JSON.stringify(settings);
        const { removed, inactive } = pruneSettings(settings, includeInactive);
        const plan = JSON.stringify(removed);
        if (confirm) {
            if (!previous || previous.command !== command || previous.original !== original || previous.plan !== plan || Date.now() > previous.expires) {
                return chat(`&ePreview missing, expired or changed. Run ${command} again.`);
            }
            if (!saveCleanedSettings(original, settings)) return chat('&cCleanup cancelled. Preview the settings again.');
            clearConfigCache('config.json');
            chat(`&aCleaned config.json. Backup saved to ${backupFolders.clean}/config.json.`);
            return chat('&7To preview recovery, run /v5 config restore clean.');
        }

        if (inactive) chat(`&7Kept ${inactive} inactive groups. Preview them with /v5 config clean all.`);
        if (!removed.length) return chat('&aNo obsolete settings to remove.');
        chat('&eCleanup preview for config.json. Check any settings added by disabled scripts.');
        removed.forEach(([group, keys]) => chat(keys ? `&7${group} &8» &f${keys.join(', ')}` : `&cEntire group &8» &f${group}`));
        if (includeInactive) chat('&cThis includes unloaded modules. Check disabled scripts and developer modules before confirming.');
        pending = { command, original, plan, expires: Date.now() + 60000 };
        chat(`&eTo remove these settings within 60 seconds, run &f${command} confirm`);
    } catch (error) {
        chat('&cCleanup failed. Check /ct console. Your original config.json was kept.');
        console.error('V5 settings cleanup failed:', error);
    }
}

v5Command('config clean', () => cleanSettings(false, false));
v5Command('config clean confirm', () => cleanSettings(false, true));
v5Command('config clean all', () => cleanSettings(true, false));
v5Command('config clean all confirm', () => cleanSettings(true, true));

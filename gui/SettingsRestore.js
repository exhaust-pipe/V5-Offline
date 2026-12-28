import { chat } from '../utils/Chat';
import { backupFolders, previewRestore, restoreSettings } from '../utils/SettingsFiles';
import { clearConfigCache } from '../utils/Utils';
import { v5Command } from '../utils/V5Commands';

let pending = null;

function runRestore(scope, command, confirm) {
    const previous = pending;
    pending = null;
    try {
        if (!confirm) {
            const plan = previewRestore(scope);
            if (!plan.length) return chat('&eNo matching backup differs from your current settings.');

            const folder = scope === 'clean' ? backupFolders.clean : backupFolders.normal;
            chat(`&eRestore from ${folder}/ &f${plan.map((entry) => entry.name).join(', ')}`);
            if (scope === 'all') chat('&7Each file has its own backup. They may be from different times.');
            chat(`&7Existing files will be saved in ${backupFolders.beforeRestore}/. Scripts will reload.`);
            pending = { scope, plan, expires: Date.now() + 60000 };
            return chat(`&eTo restore within 60 seconds, run &f/${command} confirm`);
        }

        if (!previous || previous.scope !== scope || Date.now() > previous.expires || !restoreSettings(scope, previous.plan)) {
            return chat(`&ePreview missing, expired or changed. Run /${command} again.`);
        }
    } catch (error) {
        console.error('V5 settings restore failed:', error);
        return chat('&cRestore failed. Check /ct console and V5ConfigBackup/.');
    }

    clearConfigCache();
    chat('&aSettings restored. If scripts do not reload automatically, run /ct load.');
    ChatLib.command('ct load', true);
}

['', 'all', 'clean'].forEach((scope) => {
    const command = scope ? `config restore ${scope}` : 'config restore';
    v5Command(command, () => runRestore(scope, `v5 ${command}`, false));
    v5Command(`${command} confirm`, () => runRestore(scope, `v5 ${command}`, true));
});

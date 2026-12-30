import { AlertUtils, alertSettings } from '../../failsafes/AlertUtils';
import FailsafeUtils, { DEFAULT_CHAT_KEYWORDS, FAILSAFE_DEBUG, FAILSAFE_TYPES, LAG_GAP_RANGE, ROLLBACK_WINDOW } from '../../failsafes/FailsafeUtils';
import { GuiState } from '../../gui/core/GuiState';
import { File, globalAssetsDir, ScriptKey } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';

class Failsafes extends ModuleBase {
    constructor() {
        super({
            name: 'Failsafes',
            subcategory: 'Core',
            description: 'Failsafe settings.',
            tooltip: 'Failsafe config.',
            hideInModules: true,
        });

        const sectionName = 'Failsafes';
        const enabled = FAILSAFE_TYPES.filter((type) => FailsafeUtils.isEnabled(type));
        this.addDirectMultiToggle(
            'Enabled Failsafes',
            FAILSAFE_TYPES,
            false,
            null,
            'Item Change and Repeated Death notify all running macros.\nDeaths in the last five minutes give 0, 25, 50, 100, … points. Each macro decides how to respond.',
            enabled,
            sectionName
        );
        this.addDirectToggle(
            'Notify Macro Intensity',
            null,
            'Send positive increments to legacy onFailsafeIntensity subscribers. Built-in macros use trigger events independently.',
            true,
            sectionName
        );
        this.addDirectSlider('Intensity Window (s)', 10, 300, 60, null, 'Time covered by the total intensity shown in chat and history.', sectionName);
        this.addDirectRangeSlider(
            'Failsafe Detection Delay (ms)',
            500,
            5000,
            { low: 500, high: 2000 },
            null,
            'Wait before reporting a possible movement or slot change.',
            sectionName
        );
        this.addDirectRangeSlider(
            LAG_GAP_RANGE.title,
            LAG_GAP_RANGE.min,
            LAG_GAP_RANGE.max,
            LAG_GAP_RANGE.defaultValue,
            null,
            'TP and Rotation intensity starts falling at the lower gap.\nA strong match can reach zero at the upper gap.\nBoth values scale up when server ticks slow down.',
            sectionName
        );
        this.addDirectSlider(
            ROLLBACK_WINDOW.title,
            ROLLBACK_WINDOW.min,
            ROLLBACK_WINDOW.max,
            ROLLBACK_WINDOW.defaultValue,
            null,
            'Match movement this far before a gap and corrections this far after it.\nIncrease this window if corrections arrive late.',
            sectionName
        );
        this.addDirectSlider('Player Proximity Distance', 1, 10, 3, null, 'Distance in blocks for nearby player detection.', sectionName);
        this.addDirectTextInput('Chat Keywords', DEFAULT_CHAT_KEYWORDS, null, 'Separate words or phrases with commas.', sectionName);
        this.addDirectTextInput('Ignored Players', '', null, 'Separate player names with commas.', sectionName);
        this.addDirectSlider('GUI Timeout (s)', 5, 120, 30, null, 'Report a timeout after an unexpected screen stays open this long.', sectionName);

        const channel = (title, key, description) =>
            this.addDirectToggle(
                title,
                (value) => {
                    alertSettings[key] = value;
                },
                description,
                alertSettings[key],
                sectionName
            );
        channel('Show failsafe overlay', 'overlay', 'Show high and critical alerts until dismissed. Dismissing an alert leaves the macro state unchanged.');
        this.addDismissKey(sectionName);
        channel('Focus game window', 'focus', 'Bring the game to the foreground for high and critical alerts.');
        const soundLevels = this.addDirectMultiToggle(
            'Play sound on check',
            ['High', 'Critical'],
            false,
            (options) => {
                alertSettings.soundLevels = options.filter((option) => option.enabled).map((option) => option.name.toLowerCase());
                volume.visible = alertSettings.soundLevels.length > 0;
            },
            'Choose which alert levels play a sound. Clear both to mute automatic alerts.',
            FailsafeUtils.settings.soundLevels,
            sectionName
        );
        const volume = this.addDirectSlider(
            'Alert Volume (%)',
            0,
            100,
            alertSettings.volume,
            (value) => AlertUtils.setVolume(value),
            'Adjust alerts and sound previews. Set to 0 to mute them.',
            sectionName
        );
        soundLevels.callback(soundLevels.options);
        this.addDirectMultiToggle(
            'Failsafe sound',
            this.getFilesInDir(),
            true,
            (options) => {
                const selected = options.find((option) => option.enabled);
                if (selected) alertSettings.soundName = selected.name;
            },
            'Select a local WAV file.',
            alertSettings.soundName,
            sectionName
        );
        this.addDirectButton('Preview sound', () => AlertUtils.previewSound(), 'Play the selected sound once, even when sound alerts are off.', sectionName);
        this.addDirectButton(
            'Preview alert',
            () => AlertUtils.triggerReaction(),
            'Preview a high alert without changing macro state or history. Sound plays only if High is selected. Also available with /v5failsafes preview.',
            sectionName
        );
        this.addDirectButton(
            'Failsafe history',
            () => AlertUtils.printHistory(),
            'Print recent events in local chat. Use /v5failsafes <page> for older events.',
            sectionName
        );
        this.addDirectToggle(
            FAILSAFE_DEBUG,
            null,
            'Show network timing and failsafe intensity in chat.\nFor TP and Rotation, include rollback scores and reasons, even at zero.',
            false,
            sectionName
        );
    }

    addDismissKey(sectionName) {
        const key = AlertUtils.cancelKeyBind;
        let binding = false;
        const button = this.addDirectButton(
            'Dismiss Failsafe Alert',
            () => {
                binding = true;
                button.setButtonText('Press a key');
            },
            'Click and press a key to dismiss the overlay and stop the sound. Esc cancels rebinding.',
            sectionName
        );
        const refresh = () => {
            binding = false;
            button.setButtonText(key.getKeyCode() === Keyboard.KEY_NONE ? 'Unbound' : key.getKeyName());
        };
        refresh();
        register('guiClosed', refresh);
        register('guiMouseClick', (x, y, button, pressed) => {
            if (binding && pressed) refresh();
        });
        register('guiKey', (char, keyCode, gui, event) => {
            if (keyCode <= 0) return;
            if (binding && GuiState.myGui.isOpen()) {
                cancel(event);
                if (keyCode !== ScriptKey.ESCAPE) {
                    key.setKeyCode(keyCode);
                    AlertUtils.saveDismissKey();
                }
                refresh();
            } else if (AlertUtils.overlay && keyCode === key.getKeyCode()) {
                AlertUtils.disableReaction();
            }
        });
    }

    getFilesInDir() {
        const targetPath = new File(globalAssetsDir, 'failsafes/sounds');
        const fileNames = [];
        for (const file of targetPath.listFiles() || []) {
            const name = file.getName();
            if (file.isFile() && name.endsWith('.wav')) fileNames.push(name.slice(0, -4));
        }

        return fileNames.sort((a, b) => a.localeCompare(b));
    }
}

export default new Failsafes();

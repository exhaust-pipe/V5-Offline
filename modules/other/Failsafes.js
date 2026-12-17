import { AlertUtils } from '../../failsafes/AlertUtils';
import { FAILSAFE_DEBUG, LAG_GAP_RANGE, ROLLBACK_WINDOW } from '../../failsafes/FailsafeUtils';
import { getSetting } from '../../gui/GuiSave';
import { File, globalAssetsDir } from '../../utils/Constants';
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

        this.tp = true;
        this.rotation = true;
        this.velocity = true;
        this.slotChange = true;
        this.chatMention = true;
        this.playerGrief = true;
        this.clipOnBan = true;
        this.playerProximityDistance = 3;
        this.actionDelay = { low: 500, high: 2000 };
        this.pingOnCheck = 'None';
        this.playSoundOnCheck = true;
        this.notifyMacroIntensity = true;
        this.lastBanLogTime = 0;

        const sectionName = 'Failsafes';

        this.addDirectToggle(
            'Notify Macro Intensity',
            (value) => {
                this.notifyMacroIntensity = value;
            },
            'Notify running macros of the intensity added by each failsafe trigger. Trigger reasons are sent regardless of this setting.',
            this.notifyMacroIntensity,
            sectionName
        );

        this.addDirectMultiToggle(
            'Enabled Failsafes',
            ['TP', 'Rotation', 'Velocity', 'Slot Change', 'Chat Mention', 'Player Grief'],
            false,
            (value) => {
                const enabled = Array.isArray(value) ? value : [];
                this.tp = enabled.includes('TP');
                this.rotation = enabled.includes('Rotation');
                this.velocity = enabled.includes('Velocity');
                this.slotChange = enabled.includes('Slot Change');
                this.chatMention = enabled.includes('Chat Mention');
                this.playerGrief = enabled.includes('Player Grief');
            },
            'Select which failsafes are enabled',
            ['TP', 'Rotation', 'Velocity', 'Slot Change', 'Chat Mention', 'Player Grief'],
            sectionName
        );
        this.addDirectRangeSlider(
            'Failsafe Detection Delay (ms)',
            500,
            5000,
            this.actionDelay,
            (value) => {
                this.actionDelay = value;
            },
            'Delay in milliseconds between detection of failsafe',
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
        this.addDirectToggle(
            FAILSAFE_DEBUG,
            null,
            'Show network timing and failsafe intensity in chat.\nFor TP and Rotation, include rollback scores and reasons, even at zero.',
            false,
            sectionName
        );
        this.addDirectSlider(
            'Player Proximity Distance',
            1,
            10,
            this.playerProximityDistance,
            (value) => {
                this.playerProximityDistance = value;
            },
            'Distance in blocks for player nearby detection',
            sectionName
        );
        this.addDirectToggle(
            'Clip on ban',
            (value) => {
                this.clipOnBan = value;
            },
            'Toggle clip on ban',
            this.clipOnBan,
            sectionName
        );
        this.addDirectToggle(
            'Play sound on check',
            (value) => {
                this.playSoundOnCheck = value;
            },
            'Toggle play sound on check',
            this.playSoundOnCheck,
            sectionName
        );
        this.addDirectMultiToggle(
            'Failsafe sound',
            this.getFilesInDir(),
            true,
            () => {
                const selectedFiles = getSetting('Failsafes', 'Failsafe sound');
                if (!Array.isArray(selectedFiles)) return;
                const enabledNames = selectedFiles.filter((fileObject) => fileObject.enabled).map((fileObject) => fileObject.name);
                if (enabledNames.length === 0) return;

                const singleEnabledName = enabledNames[0] + '.wav';

                AlertUtils.setFailsafeSound(singleEnabledName);
            },
            null,
            false,
            sectionName
        );
    }

    getFilesInDir() {
        const targetPath = new File(globalAssetsDir, 'failsafes/sounds');

        if (!targetPath.exists() || !targetPath.isDirectory()) {
            this.message('&cError: Directory not found.');
            return [];
        }

        const fileArray = targetPath.listFiles();
        const fileNames = [];

        if (!fileArray) return [];

        for (const file of fileArray) {
            const name = file.getName();
            if (name.endsWith('.wav')) fileNames.push(name.slice(0, -4));
        }

        return fileNames.sort((a, b) => a.localeCompare(b));
    }
}

export default new Failsafes();

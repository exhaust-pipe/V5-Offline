import { V5ConfigFile } from '../utils/Constants';
import { finiteNumber } from '../utils/NumberUtils';

export const LAG_GAP_RANGE = { title: 'Lag Gap Range (ms)', min: 100, max: 2000, defaultValue: { low: 250, high: 750 } };
export const ROLLBACK_WINDOW = { title: 'Rollback Window (ms)', min: 50, max: 1000, defaultValue: 250 };
export const FAILSAFE_DEBUG = 'Failsafe Debug';

function readLagRange(value) {
    const { min, max, defaultValue } = LAG_GAP_RANGE;
    const low = Number.parseFloat(value?.low);
    const high = Number.parseFloat(value?.high);
    if (!Number.isFinite(low) || !Number.isFinite(high)) return defaultValue;
    return {
        low: Math.max(min, Math.min(max, low, high)),
        high: Math.min(max, Math.max(min, low, high)),
    };
}

const DEFAULT_FAILSAFE_SETTINGS = {
    isEnabled: true,
    debug: false,
    FailsafeReactionTime: 600,
    lagGapRange: LAG_GAP_RANGE.defaultValue,
    rollbackWindowMs: ROLLBACK_WINDOW.defaultValue,
    playerProximityDistance: 3,
    pingOnCheck: 'None',
    playSoundOnCheck: true,
    notifyMacroIntensity: true,
};

class FailsafeUtils {
    constructor() {
        this.failsafeIntensity = 0;

        this._cache = {
            expiresAt: 0,
            lastModified: -1,
            config: {},
            normalized: null,
        };
        this._utils = null;
    }

    _getConfig() {
        const now = Date.now();
        const lastModified = V5ConfigFile.exists() ? V5ConfigFile.lastModified() : -1;
        const cacheValid = now < this._cache.expiresAt && this._cache.lastModified === lastModified;
        if (cacheValid) {
            return this._cache.config;
        }

        if (!this._utils) this._utils = require('../utils/Utils').Utils;
        const config = this._utils.getConfigFile('config.json');

        this._cache.expiresAt = now + 250;
        this._cache.lastModified = lastModified;
        this._cache.config = config;
        this._cache.normalized = null;

        return config;
    }

    _normalizeFailsafeConfig(failsafesConfig) {
        if (this._cache.normalized) return this._cache.normalized;

        const enabledMap = {};
        const enabledList = failsafesConfig['Enabled Failsafes'];
        if (Array.isArray(enabledList)) {
            for (const entry of enabledList) {
                if (!entry || !entry.name) continue;
                enabledMap[entry.name] = !!entry.enabled;
            }
        }

        const windowMs = Number.parseFloat(failsafesConfig[ROLLBACK_WINDOW.title]);
        const normalized = {
            enabledMap,
            rawEnabledList: enabledList,
            debug: failsafesConfig[FAILSAFE_DEBUG] === true,
            reactionInput: failsafesConfig['Failsafe Detection Delay (ms)'] ?? DEFAULT_FAILSAFE_SETTINGS.FailsafeReactionTime,
            lagGapRange: readLagRange(failsafesConfig[LAG_GAP_RANGE.title]),
            rollbackWindowMs: Math.max(ROLLBACK_WINDOW.min, Math.min(ROLLBACK_WINDOW.max, finiteNumber(windowMs, ROLLBACK_WINDOW.defaultValue))),
            playerProximityDistance: failsafesConfig['Player Proximity Distance'] ?? DEFAULT_FAILSAFE_SETTINGS.playerProximityDistance,
            playSoundOnCheck: failsafesConfig['Play sound on check'] ?? DEFAULT_FAILSAFE_SETTINGS.playSoundOnCheck,
            notifyMacroIntensity: failsafesConfig['Notify Macro Intensity'] ?? DEFAULT_FAILSAFE_SETTINGS.notifyMacroIntensity,
            pingOnCheck: 'None',
        };

        this._cache.normalized = normalized;
        return normalized;
    }

    getFailsafeSettings(name) {
        const config = this._getConfig();

        if (!config || !config['Failsafes']) {
            return DEFAULT_FAILSAFE_SETTINGS;
        }

        const normalized = this._normalizeFailsafeConfig(config['Failsafes']);
        const reactionInput = normalized.reactionInput;
        let reactionTime = DEFAULT_FAILSAFE_SETTINGS.FailsafeReactionTime;

        if (typeof reactionInput === 'object' && reactionInput.low !== undefined) {
            const { low, high } = reactionInput;
            const min = Math.min(low, high);
            const max = Math.max(low, high);
            reactionTime = Math.floor(Math.random() * (max - min + 1) + min);
        } else {
            reactionTime = finiteNumber(reactionInput, reactionTime);
        }

        const hasEnabledList = Array.isArray(normalized.rawEnabledList);
        const isEnabled = hasEnabledList
            ? (normalized.enabledMap[name] ?? false)
            : (config['Failsafes'][`${name} Failsafe`] ?? DEFAULT_FAILSAFE_SETTINGS.isEnabled);

        return {
            isEnabled,
            debug: normalized.debug,
            FailsafeReactionTime: reactionTime,
            lagGapRange: normalized.lagGapRange,
            rollbackWindowMs: normalized.rollbackWindowMs,
            playerProximityDistance: normalized.playerProximityDistance,
            pingOnCheck: normalized.pingOnCheck,
            playSoundOnCheck: normalized.playSoundOnCheck,
            notifyMacroIntensity: normalized.notifyMacroIntensity,
        };
    }

    sendFailsafeEmbed(type, severity, description, color) {}

    reportTrigger({ type, reason, intensity = 0, details = {} }) {
        const event = Object.freeze({
            type,
            reason,
            intensity: Math.max(0, finiteNumber(intensity)),
            timestamp: Date.now(),
            details: Object.freeze({ ...details }),
        });
        const settings = this.getFailsafeSettings(type);
        this.incrementFailsafeIntensity(event.intensity, settings.notifyMacroIntensity);
        require('../utils/MacroState').MacroState.notifyFailsafeTrigger(event);
        if (settings.debug && details.rollbackConfidence === undefined) require('./FailsafeDebug').showTriggerDebug(event, settings);
    }

    incrementFailsafeIntensity(amt, notify = this.getFailsafeSettings().notifyMacroIntensity) {
        const delta = Math.max(0, finiteNumber(amt));
        if (delta === 0) return;
        this.failsafeIntensity += delta;
        setTimeout(() => (this.failsafeIntensity -= delta / 10), 1000);
        if (notify) require('../utils/MacroState').MacroState.notifyFailsafeIntensity(delta);
    }

    getIntensity() {
        return Math.round(this.failsafeIntensity * 10) / 10;
    }
}

export default new FailsafeUtils();

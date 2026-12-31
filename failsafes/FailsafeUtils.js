import { V5ConfigFile } from '../utils/Constants';
import { finiteNumber } from '../utils/NumberUtils';

export const LAG_GAP_RANGE = { title: 'Lag Gap Range (ms)', min: 100, max: 2000, defaultValue: { low: 250, high: 750 } };
export const ROLLBACK_WINDOW = { title: 'Rollback Window (ms)', min: 50, max: 1000, defaultValue: 250 };
export const FAILSAFE_DEBUG = 'Failsafe Debug';
export const DEFAULT_CHAT_KEYWORDS = 'wdr,report,macro,cheat,exploit,hack,bot';
const ORIGINAL_TYPES = ['TP', 'Rotation', 'Velocity', 'Slot Change', 'Chat Mention', 'Player Grief'];
export const FAILSAFE_TYPES = [...ORIGINAL_TYPES, 'Item Change', 'GUI Open', 'Blocks Not Breaking', 'Low BPS', 'Failed Rod Cast', 'Repeated Death'];
export const DEFAULT_ENABLED = [...FAILSAFE_TYPES];

const list = (value) =>
    String(value)
        .toLowerCase()
        .split(',')
        .map((word) => word.trim())
        .filter(Boolean);
const seconds = (value, min, max, fallback) => 1000 * Math.max(min, Math.min(max, finiteNumber(value, fallback)));

function movementSummary(type, details) {
    let from, to;
    if (type === 'TP' && !details.isNullPacket) {
        const { fromX, fromY, fromZ, toX, toY, toZ } = details;
        if (![fromX, fromY, fromZ, toX, toY, toZ].every(Number.isFinite)) return null;
        const position = (x, y, z) => `${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`;
        from = position(fromX, fromY, fromZ);
        to = position(toX, toY, toZ);
    } else if (type === 'Rotation') {
        const { fromYaw, fromPitch, toYaw, toPitch } = details;
        if (![fromYaw, fromPitch, toYaw, toPitch].every(Number.isFinite)) return null;
        const angles = (yaw, pitch) => `Yaw ${yaw.toFixed(2)}° | Pitch ${pitch.toFixed(2)}°`;
        from = angles(fromYaw, fromPitch);
        to = angles(toYaw, toPitch);
    } else return null;
    return Object.freeze({ from, to, chat: `\n&c&lFrom: &r&7${from}\n&c&lTo: &r&7${to}` });
}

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

class FailsafeUtils {
    constructor() {
        this.scores = [];
        this.history = [];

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
        if (now < this._cache.expiresAt) return this._cache.config;
        const lastModified = V5ConfigFile.exists() ? V5ConfigFile.lastModified() : -1;
        this._cache.expiresAt = now + 250;
        if (this._cache.normalized && this._cache.lastModified === lastModified) return this._cache.config;

        if (!this._utils) this._utils = require('../utils/Utils').Utils;
        const config = this._utils.getConfigFileCached('config.json', 0);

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
                if (typeof entry === 'string') enabledMap[entry] = true;
                else if (entry && entry.name) enabledMap[entry.name] = !!entry.enabled;
            }
        }

        for (const type of FAILSAFE_TYPES) {
            if (enabledMap[type] !== undefined) continue;
            const fallback = DEFAULT_ENABLED.includes(type);
            enabledMap[type] = Array.isArray(enabledList) ? !ORIGINAL_TYPES.includes(type) && fallback : (failsafesConfig[`${type} Failsafe`] ?? fallback);
        }
        const windowMs = Number.parseFloat(failsafesConfig[ROLLBACK_WINDOW.title]);
        const sound = failsafesConfig['Play sound on check'];
        const soundLevels = Array.isArray(sound) ? sound.filter((option) => option?.enabled).map((option) => option.name) : sound === false ? [] : ['Critical'];
        const normalized = {
            enabledMap,
            debug: failsafesConfig[FAILSAFE_DEBUG] === true,
            reactionInput: failsafesConfig['Failsafe Detection Delay (ms)'] ?? { low: 500, high: 2000 },
            lagGapRange: readLagRange(failsafesConfig[LAG_GAP_RANGE.title]),
            rollbackWindowMs: Math.max(ROLLBACK_WINDOW.min, Math.min(ROLLBACK_WINDOW.max, finiteNumber(windowMs, ROLLBACK_WINDOW.defaultValue))),
            playerProximityDistance: failsafesConfig['Player Proximity Distance'] ?? 3,
            soundLevels,
            playSoundOnCheck: soundLevels.length > 0,
            notifyMacroIntensity: failsafesConfig['Notify Macro Intensity'] ?? true,
            chatKeywords: list(failsafesConfig['Chat Keywords'] ?? DEFAULT_CHAT_KEYWORDS),
            ignoredPlayers: new Set(list(failsafesConfig['Ignored Players'] ?? '')),
            guiTimeoutMs: seconds(failsafesConfig['GUI Timeout (s)'], 5, 120, 30),
            intensityWindowMs: seconds(failsafesConfig['Intensity Window (s)'], 10, 300, 60),
        };

        this._cache.normalized = normalized;
        return normalized;
    }

    get settings() {
        return this._normalizeFailsafeConfig(this._getConfig()?.Failsafes || {});
    }

    isEnabled(type) {
        return this.settings.enabledMap[type] !== false;
    }

    getFailsafeSettings(name) {
        const { reactionInput, enabledMap, ...settings } = this.settings;
        const low = finiteNumber(reactionInput?.low ?? reactionInput, 600);
        const high = finiteNumber(reactionInput?.high, low);
        return {
            ...settings,
            isEnabled: enabledMap[name] !== false,
            FailsafeReactionTime: Math.floor(Math.random() * (Math.abs(high - low) + 1) + Math.min(low, high)),
        };
    }

    getHistory() {
        return this.history.slice();
    }

    record({ type, reason, intensity = 0, level, macro, action, total, source = null, movement = null }) {
        let network;
        try {
            network = require('../utils/player/ServerInfo').getServerInfo();
        } catch (error) {
            console.error(`Failsafe network sample: ${error}`);
        }
        const entry = Object.freeze({
            timestamp: Date.now(),
            type,
            level,
            macro,
            source,
            reason: type === 'Chat Mention' || type === 'Player Grief' ? type : reason,
            movement,
            action,
            intensity,
            total: total ?? this.getIntensity(),
            ping: network?.ping || null,
            tps: network?.tps ?? null,
        });
        this.history.unshift(entry);
        if (this.history.length > 50) this.history.pop();
        return entry;
    }

    alert(entry) {
        if (entry.level === 'info') return;
        try {
            require('./AlertUtils').AlertUtils.alert(entry);
        } catch (e) {
            console.error(`Failsafe alert: ${e}\n${e.stack}`);
        }
    }

    reportAction(macro, type, reason, action, level, total) {
        try {
            const entry = this.record({ macro, type, reason, action, level, total });
            // A stop can replace the detection overlay. Keep the movement on screen without repeating it in chat or history.
            const detection = this.currentDetection;
            const sameMovement = detection?.movement && detection.type === type && detection.reason === reason;
            this.alert(sameMovement ? { ...entry, movement: detection.movement } : entry);
            require('../utils/Chat').chatFailsafe(`&e${macro} &7- ${action} &f${reason}`, false);
        } catch (error) {
            console.error(`Failsafe action notification: ${error}`);
        }
    }

    reportFromRun(run, type, reason, details = {}) {
        const { MacroState } = require('../utils/MacroState');
        if (!run || !MacroState.isCurrentRun(run)) return;
        if (type === 'Item Change') {
            this._publish({ type, reason, intensity: 50, details }, MacroState.getFailsafeRuns(), 'global', run.module.name);
            return;
        }
        this._publish({ type, reason, details }, MacroState.getLocalFailsafeRuns(run), 'local', run.module.name);
    }

    reportTrigger(trigger) {
        if (trigger.scope === 'local' || trigger.source != null) return;
        const { MacroState } = require('../utils/MacroState');
        const recipients = trigger.runs ? trigger.runs.filter((run) => MacroState.isCurrentRun(run)) : MacroState.getFailsafeRuns();
        if (recipients.length) this._publish(trigger, recipients);
    }

    _publish(trigger, recipients, scope = 'global', source = null) {
        const { MacroState } = require('../utils/MacroState');
        const { type, reason, intensity = 0, details = {}, infoOnly = false } = trigger;
        if (!this.isEnabled(type)) return;
        const local = scope === 'local';
        const delta = local || infoOnly ? 0 : Math.max(0, finiteNumber(intensity));
        const event = Object.freeze({
            type,
            reason,
            scope,
            source,
            intensity: delta,
            infoOnly,
            timestamp: Date.now(),
            details: Object.freeze({ ...details }),
        });
        const settings = this.settings;
        if (delta) this.incrementFailsafeIntensity(delta, false);
        let entry;
        try {
            entry = this.record({
                type,
                reason,
                movement: movementSummary(type, details),
                source,
                intensity: delta,
                level: event.infoOnly ? 'info' : delta >= 50 ? 'high' : 'warning',
                action: event.infoOnly ? 'Recorded' : 'Detected',
                macro: local
                    ? recipients[0].module.name
                    : recipients
                          .filter((run) => !recipients.includes(run.parent))
                          .map((run) => run.module.name)
                          .join(', '),
            });
            const score = delta ? ` &7(+${delta}, recent ${entry.total})` : '';
            const origin = source ? `&e${source} &7- ` : '';
            require('../utils/Chat').chatFailsafe(`${origin}&c${reason}${score}${entry.movement?.chat ?? ''}`, false);
        } catch (error) {
            console.error(`Failsafe history or chat: ${error}`);
        }
        const previous = this.currentDetection;
        this.currentDetection = entry;
        try {
            if (delta && settings.notifyMacroIntensity) MacroState.notifyFailsafeIntensity(delta, recipients);
            MacroState.notifyFailsafeTrigger(event, recipients);
        } finally {
            this.currentDetection = previous;
        }
        if (entry) this.alert(entry);
        if (settings.debug && !local && details.rollbackConfidence === undefined) require('./FailsafeDebug').showTriggerDebug(event, settings);
    }

    incrementFailsafeIntensity(amt, notify = this.settings.notifyMacroIntensity) {
        const delta = Math.max(0, finiteNumber(amt));
        if (delta === 0) return;
        const now = Date.now();
        const last = this.scores[this.scores.length - 1];
        if (last && now - last.at < 1000) last.delta += delta;
        else this.scores.push({ at: now, delta });
        this.getIntensity();
        if (notify) require('../utils/MacroState').MacroState.notifyFailsafeIntensity(delta);
    }

    getIntensity() {
        const now = Date.now();
        const window = this.settings.intensityWindowMs;
        while (this.scores.length && now - this.scores[0].at >= window) this.scores.shift();
        const total = this.scores.reduce((sum, score) => sum + score.delta * (1 - Math.max(0, now - score.at) / window), 0);
        return Math.round(total * 10) / 10;
    }

    resetIntensity() {
        this.scores.length = 0;
    }
}

export default new FailsafeUtils();

import { sendCommand } from './player/Actions';
import { notificationManager } from '../gui/NotificationManager';
import { OverlayManager } from '../gui/OverlayUtils';
import { Categories } from '../gui/categories/CategorySystem';
import FailsafeUtils from '../failsafes/FailsafeUtils';
import { checkGui, checkTool } from '../failsafes/RunChecks';
import { Chat } from './Chat';
import { cancelLimboRecovery } from './LimboRecovery';
import { MacroState } from './MacroState';
import { isNetworkStable } from './player/ServerInfo';
import { guardWorldCallback, ScheduleTask } from './ScheduleTask';
import { manager } from './SkyblockEvents';
import { resetAreaCache } from './TabListUtils';
import { Utils } from './Utils';

const restartDelay = () => Utils.randomInt(5000, 10000);
let restart = null;
const restartTick = register('tick', () => {
    const request = restart;
    if (!request || Date.now() < request.at) return;
    const { owner } = request;
    if (!canHandleRestart(owner) || !World.isLoaded() || !Player.getPlayer()) return clearRestart();

    if (!request.handled) {
        // A busy module defers with false. Modules that already know how to return can supply just the outbound command.
        const command = owner.onServerRestart();
        if (request !== restart || command === false) return;
        request.handled = true;
        if (typeof command !== 'string') return restartTick.unregister();
        request.command = command;
    }

    if (request.attempts >= 3) {
        owner.message('&cServer transfer timed out. Resuming normal work.');
        return clearRestart();
    }
    request.attempts++;
    request.at = Date.now() + restartDelay();
    sendCommand(request.command, owner);
}).unregister();

function clearRestart() {
    restart = null;
    restartTick.unregister();
}

function canHandleRestart(module) {
    return module?.enabled && !module.isParentManaged && typeof module.onServerRestart === 'function' && module.allowRestartWarp !== false;
}

manager.subscribe('serverrestart', () => {
    if (restart) return;
    const active = MacroState.getModule(MacroState.getActiveMacro());
    const owner = canHandleRestart(active) ? active : Array.from(MacroState.modules.values()).find(canHandleRestart);
    if (!owner) return;
    const delay = restartDelay();
    restart = { owner, at: Date.now() + delay, handled: false, attempts: 0 };
    restartTick.register();
    owner.message(`&eServer restarting. Switching lobbies in ${(delay / 1000).toFixed(1)}s.`);
    owner.onServerRestartNotice?.();
});

manager.subscribe('serverchange', () => {
    if (restart && !restart.handled) clearRestart();
});

register('worldUnload', () => {
    if (!restart) return;
    clearRestart();
    resetAreaCache();
});

export class ModuleBase {
    static conditions = [];
    static conditionChecker = null;
    static worldUnloadModules = new Set();
    static worldUnloadRegister = null;
    static keybinds = null;
    static toggleKeys = [];
    static keybindUnloadRegister = null;
    static loadingUserScript = false;
    static defaultThemes = {
        Combat: '#c74d4d',
        Core: '#7c8cff',
        Farming: '#9bc53d',
        Foraging: '#4cbf7b',
        Mining: '#5a7cbb',
        Other: '#5fb0ff',
        Skills: '#65a6f0',
        Visuals: '#94a2bb',
    };

    /**
     * Create a new module
     * @param {string|object} nameOrOpts - Module name or options object
     * @param {string} [subcategory] - Subcategory name (required if nameOrOpts is string)
     * @param {string} [description=''] - Module description (required if nameOrOpts is string)
     * @param {string} [tooltip=null] - Tooltip text (required if nameOrOpts is string)
     * @param {object} [opts] - Options object with properties: name, subcategory, description, tooltip, theme, developerMode, showEnabledToggle, autoDisableOnWorldUnload, isMacro, ignoreFailsafes, recoverFromLimbo
     */
    constructor(nameOrOpts, subcategory, description = '', tooltip = null) {
        const opts = typeof nameOrOpts === 'object' ? nameOrOpts : { name: nameOrOpts, subcategory, description, tooltip };

        this.name = opts.name;
        this.subcategory = opts.subcategory;
        this.description = opts.description || '';
        this.tooltip = opts.tooltip || null;
        this.enabled = false;
        this.callbackSession = null;
        this.oid = null;
        this.hexCode = null;
        this.hideInModules = opts.hideInModules === true;
        this.isMacro = opts.isMacro === true;
        this.autoDisableOnWorldUnload = opts.autoDisableOnWorldUnload === true;
        this.showEnabledToggle = opts.showEnabledToggle ?? !this.isMacro;
        this.setTheme(opts.theme || ModuleBase.getDefaultTheme(this.subcategory));

        this.isParentManaged = false;

        this.ignoreFailsafes = opts.ignoreFailsafes === true;
        this.protectedHotbarSlots = opts.protectedHotbarSlots ?? [];

        MacroState.registerModule(this);

        this._registers = [];

        // add to gui
        if (!this.hideInModules) {
            const moduleType = opts.developerMode === true ? 'developer' : ModuleBase.loadingUserScript ? 'user' : null;
            Categories.addCategoryItem(this.subcategory, this.name, this.description, this.tooltip, moduleType);
        }

        if (opts.autoDisableOnWorldUnload) {
            ModuleBase.worldUnloadModules.add(this);
            ModuleBase.worldUnloadRegister ??= register('worldUnload', () => {
                ModuleBase.worldUnloadModules.forEach((module) => module.toggle(false, module.isParentManaged, 'world-unload'));
            });
        }

        this.recoverFromLimbo = opts.recoverFromLimbo !== false;

        ModuleBase.setupConditionChecker();
    }

    get serverRestartPending() {
        return restart?.owner === this && !restart.handled;
    }

    get serverRestartHandled() {
        return restart?.owner === this && restart.handled;
    }

    static getDefaultTheme(subcategory) {
        return ModuleBase.defaultThemes[subcategory] || '#5fb0ff';
    }

    static setupConditionChecker() {
        if (ModuleBase.conditionChecker) return ModuleBase.syncConditionChecker();

        ModuleBase.conditionChecker = register('tick', () => {
            for (const item of ModuleBase.conditions) {
                if (item.ownerEnabled && !item.parent.enabled) continue;
                const shouldBeActive = !!item.condition();

                if (shouldBeActive && !item.isRegistered) {
                    item.action.register();
                    item.isRegistered = true;
                } else if (!shouldBeActive && item.isRegistered) {
                    item.action.unregister();
                    item.isRegistered = false;
                }
            }
        }).unregister();
        ModuleBase.syncConditionChecker();
    }

    static syncConditionChecker() {
        const shouldPoll = ModuleBase.conditions.some((item) => !item.ownerEnabled || item.parent.enabled);
        if (shouldPoll && !ModuleBase.conditionChecker.isRegistered()) ModuleBase.conditionChecker.register();
        else if (!shouldPoll && ModuleBase.conditionChecker.isRegistered()) ModuleBase.conditionChecker.unregister();

        for (const item of ModuleBase.conditions) {
            if (item.ownerEnabled && !item.parent.enabled && item.isRegistered) {
                item.action.unregister();
                item.isRegistered = false;
            }
        }
    }

    // automatically handle enabling/disabling of registers
    trackRegister(register) {
        if (register && register.register && register.unregister) {
            this._registers.push(register);
        }
        return register;
    }

    resetCallbackSession(parent) {
        if (this.callbackSession) this.callbackSession.active = false;
        this.callbackSession = this.enabled ? { active: true, parent } : null;
    }

    guardCallback(callback) {
        const session = this.callbackSession;
        return guardWorldCallback((...args) => {
            if (!this.enabled || session !== this.callbackSession) return;
            // A child can remain enabled until its parent finishes cleanup or rebinds it.
            for (let link = session; link; link = link.parent) {
                if (!link.active) return;
            }
            return callback.apply(this, args);
        });
    }

    scheduleTask(delay, callback) {
        if (typeof delay === 'function') return ScheduleTask(this.guardCallback(delay));
        ScheduleTask(delay, this.guardCallback(callback));
    }

    on(registerName, callback) {
        const h = register(registerName, callback).unregister();
        return this.trackRegister(h);
    }

    // toggle register based on the condition
    when(condition, registerName, callback, ownerEnabled = false) {
        const actionRegister = register(registerName, callback).unregister();

        ModuleBase.conditions.push({
            parent: this,
            condition: condition,
            action: actionRegister,
            isRegistered: false,
            ownerEnabled,
        });
        ModuleBase.syncConditionChecker();
    }

    /**
     * Toggle the module on/off
     * @param {boolean} [value] - Optional: force specific state (true/false). If undefined, toggles current state.
     * @param {boolean|ModuleBase} [parentManaged=false] - Pass the parent macro to share local events with its current run. Legacy callers may pass true.
     * @param {string} [toggleContext='user'] - Source of the toggle event (user, scheduler).
     */
    toggle(value, parentManaged = false, toggleContext = 'user') {
        const newVal = typeof value === 'boolean' ? value : !this.enabled;
        const parent = parentManaged?.failsafeRun;
        const parentSession = parentManaged?.callbackSession;
        parentManaged = !!parentManaged;
        // A parent may disable its own children in onDisable. Preserve the cause of that explicit cleanup.
        if (!newVal && this.failsafeRun?.parent?.stopType && toggleContext === 'user') {
            this.failsafeRun.stopType = this.failsafeRun.parent.stopType;
            toggleContext = 'failsafe';
        }
        if (this.isMacro && (newVal || toggleContext === 'failsafe')) cancelLimboRecovery(this);
        if (restart?.owner === this && (!newVal || parentManaged)) clearRestart();

        if (this.enabled === newVal) {
            if (newVal) {
                const changedOwner =
                    this.isParentManaged !== parentManaged ||
                    (parent && this.failsafeRun?.parent !== parent) ||
                    (parentSession && this.callbackSession?.parent !== parentSession);
                if (changedOwner) this.resetCallbackSession(parentSession);
                this.isParentManaged = parentManaged;
                if (this.isMacro && changedOwner) MacroState.startFailsafeRun(this, parent);
            }
            return;
        }

        this.enabled = newVal;
        this.resetCallbackSession(parentSession);

        if (newVal) {
            this.isParentManaged = parentManaged;

            if (this.isMacro) {
                Client.setMacroEnabled(true);
                MacroState.onModuleEnabled(this.name, parent);
            }

            if (this.oid && !this.isParentManaged) {
                OverlayManager.startTime(this.oid, this.isMacro);
            }

            try {
                this.onEnable();
            } catch (e) {
                console.error(`Error in ${this.name}.onEnable():`);
                console.error('V5 Caught error' + e + e.stack);
                this.toggle(false, parentManaged, toggleContext);
                return;
            }
            if (!this.enabled) return;
            this._registers.forEach((h) => h.register());
            ModuleBase.syncConditionChecker();
        } else {
            const disabledRun = this.failsafeRun;
            if (this.isMacro) {
                MacroState.onModuleDisabled(this.name, toggleContext);
                Client.setMacroEnabled(MacroState.isMacroRunning());
            }

            if (this.oid) {
                if (this.isMacro) {
                    OverlayManager.pauseTime(this.oid);
                } else {
                    OverlayManager.resetTime(this.oid);
                }
            }

            this._registers.forEach((h) => h.unregister());
            ModuleBase.syncConditionChecker();
            try {
                this.onDisable(toggleContext);
            } catch (e) {
                console.error(`Error in ${this.name}.onDisable():`);
                console.error('V5 Caught error' + e + e.stack);
            } finally {
                if (disabledRun) disabledRun.stopType = null;
            }

            this.isParentManaged = false;
        }
        if (this.isMacro) MacroState.notifyModuleChange(this, this.enabled, toggleContext);
    }

    setTheme(hexCode) {
        if (!hexCode || typeof hexCode !== 'string') {
            this.hexCode = null;
            return this;
        }

        if (hexCode.startsWith('&#') || hexCode.startsWith('&')) {
            this.hexCode = hexCode;
            return this;
        }

        this.hexCode = `&${hexCode}`;
        return this;
    }

    message(message) {
        if (!this.name) return Chat.message('&cModule message error!');
        const theme = this.hexCode || `&${ModuleBase.getDefaultTheme(this.subcategory)}`;
        if (theme.startsWith('&#')) {
            return Chat.message(new TextComponent({ text: `${this.name}: `, color: `#${theme.slice(2)}` }, `&f${message}`));
        }
        if (theme.startsWith('#')) {
            return Chat.message(new TextComponent({ text: `${this.name}: `, color: theme }, `&f${message}`));
        }
        Chat.message(`${theme}${this.name}: &f${message}`);
    }

    /**
     * Check if any macro is currently running
     * @returns {boolean}
     */
    isAnyMacroRunning() {
        return MacroState.isMacroRunning();
    }

    /**
     * Get the name of the currently active macro
     * @returns {string|null}
     */
    getActiveMacroName() {
        return MacroState.getActiveMacro();
    }

    /**
     * Get the start time of the current macro session
     * @returns {number}
     */
    getMacroStartTime() {
        return MacroState.getStartTime();
    }

    bindToggleKey(title = `Toggle ${this.name}`) {
        const existingKeybinds = (ModuleBase.keybinds ??= Utils.getConfigFile('keybinds.json') || {});
        const savedKeycode = existingKeybinds[title] || Keyboard.KEY_NONE;
        this._wrappedKeyTitle = title;
        this._wrappedKey = new KeyBind(title, savedKeycode, `v5_${this.subcategory.toLowerCase()}`);

        this._wrappedKey.registerKeyPress(() => {
            this.requestToggleFromUser();
        });

        ModuleBase.toggleKeys.push({ title, keybind: this._wrappedKey });
        ModuleBase.keybindUnloadRegister ??= register('gameUnload', () => {
            ModuleBase.keybinds = Utils.getConfigFile('keybinds.json') || {};
            ModuleBase.toggleKeys.forEach(({ title, keybind }) => {
                ModuleBase.keybinds[title] = keybind.getKeyCode();
            });
            Utils.writeConfigFile('keybinds.json', ModuleBase.keybinds);
        });
        return this;
    }

    /**
     * Toggle initiated by user input (keybind/gui button).
     * Preserves scheduler cancel and parent-managed safeguards.
     * @returns {boolean} True when this action enabled the module.
     */
    requestToggleFromUser() {
        if (this.isMacro && !this.enabled) {
            if (cancelLimboRecovery(this)) {
                this.message('&eLimbo recovery cancelled.');
                return false;
            }
            const scheduler = MacroState.getModule('Scheduler');
            if (scheduler && typeof scheduler.cancelScheduledMacro === 'function') {
                if (scheduler.cancelScheduledMacro(this.name)) return false;
            }
        }

        if (this.enabled && this.isParentManaged) {
            notificationManager.add('Cannot toggle module', `${this.name} is being managed by another macro. Toggle the parent macro.`, 'ERROR', '5000');
            return false;
        }

        const wasEnabled = this.enabled;
        this.toggle();
        return !wasEnabled && this.enabled;
    }

    createOverlay(args, options = {}) {
        this.oid = this.name;
        OverlayManager.createID(this.oid, args, options);
    }

    createSchedulerOverlay(args) {
        this.oid = this.name;
        OverlayManager.createSchedulerID(this.oid, args);
    }

    /**
     * Add a toggle to the module's GUI
     * @param {string} title - The title of the toggle
     * @param {function} callback - Callback function when toggle state changes
     * @param {string} [description=null] - Description/tooltip for the toggle
     * @param {boolean} [defaultValue=false] - Optional: Default value for the toggle
     */
    addToggle(title, callback, description = null, defaultValue = false) {
        return Categories.addToggle('Modules', this.name, title, callback, description, defaultValue);
    }

    /**
     * Add a toggle directly to the Settings page
     * @param {string} title - The title of the toggle
     * @param {function} callback - Callback function when toggle state changes
     * @param {string} [description=null] - Description/tooltip for the toggle
     * @param {boolean} [defaultValue=false] - Optional: Default value for the toggle
     * @param {string} [sectionName=null] - Optional: Section header within Settings
     */
    addDirectToggle(title, callback, description = null, defaultValue = false, sectionName = null) {
        return Categories.addSettingsToggle(title, callback, description, defaultValue, sectionName, 'Settings');
    }

    /**
     * Add a slider control to the module's GUI
     * @param {string} title - The title of the slider
     * @param {number} min - Minimum value
     * @param {number} max - Maximum value
     * @param {number} def - Default value
     * @param {function} callback - Callback function when slider value changes
     * @param {string} [description=null] - Description/tooltip for the slider
     */
    addSlider(title, min, max, def, callback, description = null) {
        return Categories.addSlider('Modules', this.name, title, min, max, def, callback, description);
    }

    /**
     * Add a slider directly to the Settings page
     * @param {string} title - The title of the slider
     * @param {number} min - Minimum value
     * @param {number} max - Maximum value
     * @param {number} def - Default value
     * @param {function} callback - Callback function when slider value changes
     * @param {string} [description=null] - Description/tooltip for the slider
     * @param {string} [sectionName=null] - Optional: Section header within Settings
     */
    addDirectSlider(title, min, max, def, callback, description = null, sectionName = null) {
        return Categories.addSettingsSlider(title, min, max, def, callback, description, sectionName, 'Settings');
    }

    /**
     * Add a range slider control to the module's GUI
     * @param {string} title - The title of the slider
     * @param {number} min - Minimum value
     * @param {number} max - Maximum value
     * @param {object} def - Default values {low, high}
     * @param {function} callback - Callback function when slider value changes
     * @param {string} [description=null] - Description/tooltip for the slider
     */
    addRangeSlider(title, min, max, def, callback, description = null) {
        return Categories.addRangeSlider('Modules', this.name, title, min, max, def, callback, description);
    }

    /**
     * Add a range slider directly to the Settings page
     * @param {string} title - The title of the slider
     * @param {number} min - Minimum value
     * @param {number} max - Maximum value
     * @param {object} def - Default values {low, high}
     * @param {function} callback - Callback function when slider value changes
     * @param {string} [description=null] - Description/tooltip for the slider
     * @param {string} [sectionName=null] - Optional: Section header within Settings
     */
    addDirectRangeSlider(title, min, max, def, callback, description = null, sectionName = null) {
        return Categories.addSettingsRangeSlider(title, min, max, def, callback, description, sectionName, 'Settings');
    }

    /**
     * Add a multi-toggle control to the module's GUI
     * @param {string} title - The title of the multi-toggle
     * @param {Array} options - Array of option names
     * @param {boolean} [singleSelect=false] - Whether only one option can be selected at a time
     * @param {function} callback - Callback function when selection changes
     * @param {string} [description=null] - Description/tooltip for the multi-toggle
     * @param {string} [defaultValue=false] - Optional: Default selected option name
     */
    addMultiToggle(title, options, singleSelect, callback, description = null, defaultValue = false) {
        return Categories.addMultiToggle('Modules', this.name, title, options, !!singleSelect, callback, description, defaultValue);
    }

    /**
     * Add a multi-toggle directly to the Settings page
     * @param {string} title - The title of the multi-toggle
     * @param {Array} options - Array of option names
     * @param {boolean} [singleSelect=false] - Whether only one option can be selected at a time
     * @param {function} callback - Callback function when selection changes
     * @param {string} [description=null] - Description/tooltip for the multi-toggle
     * @param {string} [defaultValue=false] - Optional: Default selected option name
     * @param {string} [sectionName=null] - Optional: Section header within Settings
     */
    addDirectMultiToggle(title, options, singleSelect, callback, description = null, defaultValue = false, sectionName = null) {
        return Categories.addSettingsMultiToggle(title, options, !!singleSelect, callback, description, defaultValue, sectionName, 'Settings');
    }

    /**
     * Add a color picker to the module's GUI
     * @param {string} title - The title of the color picker
     * @param {object} defaultColor - Default color (java.awt.Color)
     * @param {function} callback - Callback function when color changes
     * @param {string} [description=null] - Description/tooltip for the color picker
     */
    addColorPicker(title, defaultColor, callback, description = null) {
        return Categories.addColorPicker('Modules', this.name, title, defaultColor, callback, description);
    }

    /**
     * Add a color picker directly to the Settings page
     * @param {string} title - The title of the color picker
     * @param {object} defaultColor - Default color (java.awt.Color)
     * @param {function} callback - Callback function when color changes
     * @param {string} [description=null] - Description/tooltip for the color picker
     * @param {string} [sectionName=null] - Optional: Section header within Settings
     */
    addDirectColorPicker(title, defaultColor, callback, description = null, sectionName = null) {
        return Categories.addSettingsColorPicker(title, defaultColor, callback, description, sectionName, 'Settings');
    }

    /**
     * Add a text input to the module's GUI
     * @param {string} title - The title of the text input
     * @param {string} defaultValue - Default text
     * @param {function} callback - Callback function when text changes
     * @param {string} [description=null] - Description/tooltip
     */
    addTextInput(title, defaultValue, callback, description = null) {
        return Categories.addTextInput('Modules', this.name, title, defaultValue, callback, description);
    }

    /**
     * Add a text input directly to the Settings page
     * @param {string} title - The title of the text input
     * @param {string} defaultValue - Default text
     * @param {function} callback - Callback function when text changes
     * @param {string} [description=null] - Description/tooltip
     * @param {string} [sectionName=null] - Optional: Section header within Settings
     */
    addDirectTextInput(title, defaultValue, callback, description = null, sectionName = null) {
        return Categories.addSettingsTextInput(title, defaultValue, callback, description, sectionName, 'Settings');
    }

    /**
     * Add a button to the module's GUI
     * @param {string} title - The title of the button
     * @param {function} callback - Callback function when button is pressed
     * @param {string} [description=null] - Description/tooltip
     */
    addButton(title, callback, description = null) {
        return Categories.addButton('Modules', this.name, title, callback, description);
    }

    /**
     * Add a button directly to the Settings page
     * @param {string} title - The title of the button
     * @param {function} callback - Callback function when button is pressed
     * @param {string} [description=null] - Description/tooltip
     * @param {string} [sectionName=null] - Optional: Section header within Settings
     */
    addDirectButton(title, callback, description = null, sectionName = null) {
        return Categories.addSettingsButton(title, callback, description, sectionName, 'Settings');
    }

    /**
     * Add a popup to the module's GUI
     * @param {string} title - The title of the popup
     * @param {function} callback - Callback function when popup opens/closes
     * @param {string} [description=null] - Description/tooltip
     */
    addPopup(title, callback, description = null) {
        return Categories.addPopup('Modules', this.name, title, callback, description);
    }

    /**
     * Add a popup directly to the Settings page
     * @param {string} title - The title of the popup
     * @param {function} callback - Callback function when popup opens/closes
     * @param {string} [description=null] - Description/tooltip
     * @param {string} [sectionName=null] - Optional: Section header within Settings
     */
    addDirectPopup(title, callback, description = null, sectionName = null) {
        return Categories.addSettingsPopup(title, callback, description, sectionName, 'Settings');
    }

    /**
     * Add a separator to the module's GUI
     * @param {string} title - The title of the separator
     * @param {boolean} [fullWidth=false] - Whether the separator spans the full panel width
     */
    addSeparator(title, fullWidth = false) {
        return Categories.addSeparator('Modules', this.name, title, fullWidth);
    }

    /**
     * Add a separator directly to the Settings page
     * @param {string} title - The title of the separator
     */
    addDirectSeparator(title) {
        return Categories.addSettingsSeparator(title, 'Settings');
    }

    // Allow for overriding onEnable and onDisable if you need more control
    // not required
    onEnable() {}
    onDisable() {}
    onFailsafeIntensity(delta) {}
    onFailsafeTrigger(event) {}

    getProtectedHotbarSlots() {
        const slots = typeof this.protectedHotbarSlots === 'function' ? this.protectedHotbarSlots(this) : this.protectedHotbarSlots;
        return [...new Set(slots.filter((slot) => Number.isInteger(slot) && slot >= 0 && slot < 9))];
    }

    isFailsafeEnabled(type) {
        return this.enabled && !this.ignoreFailsafes && !!this.failsafeRun && FailsafeUtils.isEnabled(type);
    }

    isFailsafeNetworkStable() {
        return isNetworkStable();
    }

    checkFailsafeTool(valid, reason, slot) {
        return checkTool(this.ignoreFailsafes ? null : this.failsafeRun, valid, reason, slot);
    }

    checkUnexpectedGui(unexpected) {
        return checkGui(this.ignoreFailsafes ? null : this.failsafeRun, unexpected);
    }

    emitFailsafe(type, reason, details = {}) {
        if (this.failsafeRun) FailsafeUtils.reportFromRun(this.failsafeRun, type, reason, details);
    }

    reportFailsafeAction(type, reason, action, level = 'high') {
        FailsafeUtils.reportAction(this.name, type, reason, action, level);
    }

    stopForFailsafe(reason, type = 'Failsafe') {
        const run = this.failsafeRun;
        if (!run || !MacroState.isCurrentRun(run)) return;
        const total = FailsafeUtils.getIntensity();
        run.stopType = type;
        this.toggle(false, this.isParentManaged, 'failsafe');
        FailsafeUtils.reportAction(this.name, type, reason, 'Stopped', 'critical', total);
    }

    /**
     * @private
     * Saves a specific keybind description and keycode.
     */
    _saveKey(description, keycode) {
        const allKeybinds = (ModuleBase.keybinds = Utils.getConfigFile('keybinds.json') || {});
        allKeybinds[description] = keycode;
        Utils.writeConfigFile('keybinds.json', allKeybinds);
    }
}

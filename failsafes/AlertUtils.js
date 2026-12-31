import { showNotification } from '../gui/NotificationManager';
import { drawCenteredText, drawRoundedRectangleWithBorder, FontSizes, wrapTitle } from '../gui/Utils';
import { chatFailsafe } from '../utils/Chat';
import { AudioSystem, File, FloatControl, GLFW, globalAssetsDir, IS_MC_26_3, SDLVideo } from '../utils/Constants';
import { getConfigFile, writeConfigFile } from '../utils/Utils';
import FailsafeUtils from './FailsafeUtils';

export const alertSettings = { soundLevels: ['critical'], soundName: 'Tave Check', volume: 75, overlay: true, focus: false };
const DISMISS_KEY = 'Dismiss Failsafe Alert';
const RANK = { warning: 1, high: 2, critical: 3 };
const HISTORY_PAGE_SIZE = 5;
const REPEAT_MS = 4000;

class AlertUtilsClass {
    constructor() {
        this.clip = null;
        this.savedSound = null;
        this.recent = new Map();
        this.overlay = null;
        this.render = null;
        this._makeFailsafeKeybind();
        register('command', () => this.triggerReaction()).setName('trigger');
        register('command', (page) => {
            if (page === 'preview') return this.triggerReaction();
            if (page === 'dismiss') return this.disableReaction();
            this.printHistory(page);
        }).setName('v5failsafes');
    }

    alert(event) {
        if (!RANK[event.level]) return;
        Client.scheduleTask(() => {
            const now = Date.now();
            this.recent.forEach((seen, key) => {
                if (now >= seen.until) this.recent.delete(key);
            });
            const key = `${event.type}|${event.macro}`;
            const rank = RANK[event.level];
            if (this.recent.get(key)?.rank >= rank) return;
            this.recent.set(key, { rank, until: now + REPEAT_MS });

            try {
                if (this.overlay && this.overlay.preview) this.disableReaction();
                this._present(event);
            } catch (error) {
                console.error(`Failsafe alert: ${error}\n${error.stack}`);
            }
        });
    }

    _present(event) {
        const { type, reason, level, macro, action, preview, movement } = event;
        const warning = level === 'warning';
        const title = preview ? 'Failsafe preview' : `${level.toUpperCase()} · ${type}`;
        const status = macro ? `${action} · ${macro}` : action;
        const showOverlay = !warning && alertSettings.overlay && (!this.overlay || RANK[level] >= RANK[this.overlay.level]);
        const change = movement && !showOverlay ? ` From ${movement.from} to ${movement.to}.` : '';
        try {
            showNotification(title, `${status}. ${reason}${change}`, warning ? 'WARNING' : 'DANGER');
        } catch (error) {
            console.error(error);
        }
        if (warning) return;

        if (showOverlay) {
            this.overlay = { title, level, reason, status, preview, movement };
            this.render ??= Render2D.registerV5Render(() => this._drawOverlay());
        }
        if (alertSettings.soundLevels.includes(level)) this.playSound();
        if (!preview && alertSettings.focus) this._grabWindowOnFailsafe();
    }

    triggerReaction() {
        if (this.overlay && !this.overlay.preview) return;
        this._present({ preview: true, level: 'high', action: 'Preview only', reason: 'Macro state and history are unchanged.' });
        const preview = this.overlay;
        if (!preview) return;
        Client.scheduleTask(80, () => {
            if (this.overlay === preview) this.disableReaction();
        });
    }

    previewSound() {
        if (this.overlay && !this.overlay.preview) return;
        this.playSound();
    }

    _drawOverlay() {
        const alert = this.overlay;
        if (!alert) return;
        const screenW = Render2D.screen.getWidth();
        const width = Math.min(420, screenW - 24);
        if (alert.width !== width) {
            alert.width = width;
            alert.lines = wrapTitle(`${alert.status} · ${alert.reason}`, width - 32);
            if (alert.movement) {
                alert.lines.push(...wrapTitle(`From: ${alert.movement.from}`, width - 32));
                alert.lines.push(...wrapTitle(`To: ${alert.movement.to}`, width - 32));
            }
        }
        const height = 60 + alert.lines.length * 13;
        const x = (screenW - width) / 2;
        const y = Math.max(8, Render2D.screen.getHeight() / 4 - height / 2);
        const accent = alert.level === 'critical' ? 0xffff6969 : 0xffffb452;
        drawRoundedRectangleWithBorder({ x, y, width, height, radius: 8, color: 0xf51b1818, borderColor: accent, borderWidth: 1 });
        drawCenteredText(alert.title, x, width, 13, accent, y + 17);
        alert.lines.forEach((line, i) => drawCenteredText(line, x, width, FontSizes.REGULAR, 0xffffffff, y + 36 + i * 13));
        const dismiss = this.cancelKeyBind.getKeyCode() === Keyboard.KEY_NONE ? 'Use /v5failsafes dismiss' : `Press ${this.cancelKeyBind.getKeyName()}`;
        drawCenteredText(`${dismiss} to dismiss this alert`, x, width, FontSizes.MEDIUM, 0xffd5cdca, y + height - 14);
    }

    disableReaction() {
        if (this.render) Render2D.unregisterV5Render(this.render);
        this.render = null;
        this.overlay = null;
        this.clip?.stop();
    }

    printHistory(requestedPage) {
        const history = FailsafeUtils.getHistory();
        if (!history.length) return chatFailsafe('&7No failsafes recorded this session.', false);
        const pages = Math.ceil(history.length / HISTORY_PAGE_SIZE);
        const page = Math.max(1, Math.min(pages, Number.parseInt(requestedPage, 10) || 1));
        const start = (page - 1) * HISTORY_PAGE_SIZE;
        chatFailsafe(`&fRecent events &7(${page}/${pages}) &8· &7/v5failsafes <page>`, false);
        for (const entry of history.slice(start, start + HISTORY_PAGE_SIZE)) {
            const time = new Date(entry.timestamp).toTimeString().slice(0, 8);
            const ping = Number.isFinite(entry.ping) ? `${Math.round(entry.ping)} ms` : 'n/a';
            const tps = Number.isFinite(entry.tps) ? entry.tps.toFixed(1) : 'n/a';
            const macro = entry.source && entry.source !== entry.macro ? `${entry.macro} / ${entry.source}` : entry.macro;
            chatFailsafe(
                `&7${time} &f${entry.type} &7[${entry.level}] &e${entry.action} &7· ${macro || '-'}\n&f${entry.reason} &7(+${entry.intensity}, total ${entry.total}) · ${ping} · ${tps} TPS${entry.movement?.chat ?? ''}`,
                false
            );
        }
    }

    setVolume(value) {
        alertSettings.volume = Math.max(0, Math.min(100, value));
        if (this.clip && this.clip.isRunning() && !this._applyVolume()) this.clip.stop();
    }

    _applyVolume() {
        const level = alertSettings.volume / 100;
        if (!level) return false;
        const { MASTER_GAIN, VOLUME } = FloatControl.Type;
        const gain = this.clip.isControlSupported(MASTER_GAIN);
        if (!gain && !this.clip.isControlSupported(VOLUME)) return level === 1;
        const control = this.clip.getControl(gain ? MASTER_GAIN : VOLUME);
        const value = gain ? 20 * Math.log10(level) : level;
        control.setValue(Math.max(control.getMinimum(), Math.min(control.getMaximum(), value)));
        return true;
    }

    playSound() {
        if (!alertSettings.volume) return;
        const fileName = `${alertSettings.soundName}.wav`;
        try {
            if (!this.clip || this.savedSound !== fileName) {
                this._closeSound();
                const stream = AudioSystem.getAudioInputStream(new File(globalAssetsDir, `failsafes/sounds/${fileName}`));
                try {
                    this.clip = AudioSystem.getClip();
                    this.clip.open(stream);
                    this.savedSound = fileName;
                } finally {
                    stream.close();
                }
            }
            this.clip.stop();
            if (!this._applyVolume()) {
                chatFailsafe('&cThis audio output cannot adjust the failsafe volume. Sound skipped.', false);
                return;
            }
            this.clip.setFramePosition(0);
            this.clip.start();
        } catch (error) {
            this._closeSound();
            chatFailsafe(`&cCould not play ${fileName}. Check the sound file and audio output.`, false);
            console.error(error);
        }
    }

    _closeSound() {
        try {
            this.clip?.close();
        } catch (error) {
            console.error(error);
        }
        this.clip = null;
        this.savedSound = null;
    }

    saveDismissKey() {
        writeConfigFile('keybinds.json', { [DISMISS_KEY]: this.cancelKeyBind.getKeyCode() });
    }

    _makeFailsafeKeybind() {
        const keys = getConfigFile('keybinds.json') || {};
        this.cancelKeyBind = new KeyBind(DISMISS_KEY, keys[DISMISS_KEY] ?? keys['Cancel Reaction'] ?? Keyboard.KEY_K, 'v5_core');
        this.cancelKeyBind.registerKeyPress(() => {
            if (this.overlay || this.clip?.isRunning()) this.disableReaction();
        });

        register('gameUnload', () => {
            this.disableReaction();
            this._closeSound();
            this.saveDismissKey();
        });
    }

    _grabWindowOnFailsafe() {
        try {
            const windowHandle = Client.getMinecraft().getWindow().handle();

            if (IS_MC_26_3) {
                const flags = SDLVideo.SDL_GetWindowFlags(windowHandle);
                const wasIconified = (flags & SDLVideo.SDL_WINDOW_MINIMIZED) !== 0;
                const wasMaximized = (flags & SDLVideo.SDL_WINDOW_MAXIMIZED) !== 0;

                SDLVideo.SDL_ShowWindow(windowHandle);
                if (wasIconified) SDLVideo.SDL_RestoreWindow(windowHandle);
                if (wasMaximized) SDLVideo.SDL_MaximizeWindow(windowHandle);
                SDLVideo.SDL_RaiseWindow(windowHandle);
                SDLVideo.SDL_FlashWindow(windowHandle, SDLVideo.SDL_FLASH_UNTIL_FOCUSED);
                return;
            }

            const wasIconified = GLFW.glfwGetWindowAttrib(windowHandle, GLFW.GLFW_ICONIFIED) === GLFW.GLFW_TRUE;
            const wasMaximized = GLFW.glfwGetWindowAttrib(windowHandle, GLFW.GLFW_MAXIMIZED) === GLFW.GLFW_TRUE;

            GLFW.glfwSetWindowAttrib(windowHandle, GLFW.GLFW_FOCUS_ON_SHOW, GLFW.GLFW_TRUE);
            GLFW.glfwShowWindow(windowHandle);

            if (wasIconified) {
                GLFW.glfwRestoreWindow(windowHandle);
            }

            if (wasMaximized) {
                GLFW.glfwMaximizeWindow(windowHandle);
            }

            GLFW.glfwFocusWindow(windowHandle);
            GLFW.glfwRequestWindowAttention(windowHandle);
        } catch (e) {
            chatFailsafe('&cCould not focus the game window.', false);
            console.error(e);
        }
    }
}

export const AlertUtils = new AlertUtilsClass();

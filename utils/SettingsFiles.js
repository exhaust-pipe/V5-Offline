import { Files, StandardCopyOption, V5ConfigFile } from './Constants';

const directory = V5ConfigFile.toPath().getParent();
const settingsFiles = new Set([
    'config.json',
    'keybinds.json',
    'macro-toggle.json',
    'OverlayPositions/overlays.json',
    'OverlayPositions/hud_positions.json',
    'OverlayPositions/music_overlay.json',
    'Gifs/gif_positions.json',
]);
const unreadable = new Set();
let initialized = false;
let loadFailed = false;

export const isSettingsFile = (name) => settingsFiles.has(name);
export const canSaveSettingsFile = (name) => initialized && !loadFailed && isSettingsFile(name) && !unreadable.has(name);

export function finishSettingsLoad() {
    initialized = true;
}

export function blockSettingsWrites() {
    loadFailed = true;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function readDocument(name) {
    const path = directory.resolve(name);
    try {
        if (Files.notExists(path)) return { path, text: null, data: {} };

        const text = String(Files.readString(path));
        const data = JSON.parse(text);
        if (
            !isObject(data) ||
            (name === 'config.json' && !Object.values(data).every(isObject)) ||
            (name === 'keybinds.json' && !Object.values(data).every(Number.isInteger))
        ) {
            throw new Error(`Invalid settings structure in ${name}`);
        }
        return { path, text, data };
    } catch (error) {
        unreadable.add(name);
        throw error;
    }
}

export function readSettingsFile(name, fallback) {
    // Background readers poll frequently. Retry a failed file only on explicit load.
    if (fallback !== undefined && unreadable.has(name)) return fallback;
    return readDocument(name).data;
}

function replaceFile(path, text) {
    const temp = Files.createTempFile(path.getParent(), 'v5-', '.tmp');
    try {
        Files.writeString(temp, text);
        Files.move(temp, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    } finally {
        Files.deleteIfExists(temp);
    }
}

export function saveCleanedSettings(original, cleaned) {
    if (!canSaveSettingsFile('config.json')) return false;
    const { path, text, data } = readDocument('config.json');
    if (text === null || JSON.stringify(data) !== original) return false;

    // Keep the pre-cleanup copy even after the next normal GUI save.
    const output = JSON.stringify(cleaned, null, 2);
    replaceFile(directory.resolve('config.json.clean.bak'), text);
    replaceFile(path, output);
    return true;
}

export function writeSettingsFile(name, changes) {
    if (!canSaveSettingsFile(name)) return null;

    const { path, text, data } = readDocument(name);
    const hasPreviousSettings = Object.keys(data).length > 0;
    // Disabled modules and optional scripts may own settings absent from this session.
    Object.keys(changes).forEach((key) => {
        const value = changes[key];
        data[key] = name === 'config.json' ? { ...(data[key] ?? {}), ...value } : value;
    });

    const output = JSON.stringify(data, null, 2);
    if (text === output) return data;

    if (text === null) Files.createDirectories(path.getParent());
    if (hasPreviousSettings) replaceFile(directory.resolve(name + '.bak'), text);
    replaceFile(path, output);
    return data;
}

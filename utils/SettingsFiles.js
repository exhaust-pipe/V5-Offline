import { Arrays, Files, StandardCopyOption, V5ConfigFile, globalAssetsDir } from './Constants';

const directory = V5ConfigFile.toPath().getParent();
// Each V5Config folder can be merged directly into modules while the game is closed.
export const backupFolders = {
    normal: 'V5ConfigBackup/V5Config',
    clean: 'V5ConfigBackup/before-clean/V5Config',
    beforeRestore: 'V5ConfigBackup/before-restore/V5Config',
};
const backups = directory.resolveSibling(backupFolders.normal);
const cleanupBackup = directory.resolveSibling(backupFolders.clean).resolve('config.json');
const beforeRestore = directory.resolveSibling(backupFolders.beforeRestore);

['README_zh.txt', 'README_en.txt'].forEach((name) => {
    const guide = backups.getParent().resolve(name);
    try {
        if (!Files.notExists(guide)) return;
        Files.createDirectories(guide.getParent());
        Files.copy(globalAssetsDir.toPath().resolve('V5ConfigBackup').resolve(name), guide);
    } catch (error) {
        console.error(`V5 could not create V5ConfigBackup/${name}:`, error);
    }
});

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
    // Include unchanged files in an offline restore without rotating existing backups on startup.
    settingsFiles.forEach((name) => {
        if (!canSaveSettingsFile(name)) return;
        try {
            const target = backups.resolve(name);
            if (!Files.notExists(target)) return;
            const { text, data } = readDocument(name);
            if (Object.keys(data).length) replaceFile(target, text);
        } catch (error) {
            console.error(`V5 could not create the initial backup of ${name}:`, error);
        }
    });
}

export function blockSettingsWrites() {
    loadFailed = true;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function parseSettings(name, text) {
    const data = JSON.parse(text);
    if (
        !isObject(data) ||
        (name === 'config.json' && !Object.values(data).every(isObject)) ||
        (name === 'keybinds.json' && !Object.values(data).every(Number.isInteger))
    ) {
        throw new Error(`Invalid settings structure in ${name}`);
    }
    return data;
}

function readDocument(name) {
    const path = directory.resolve(name);
    try {
        if (Files.notExists(path)) return { path, text: null, data: {} };

        const text = String(Files.readString(path));
        return { path, text, data: parseSettings(name, text) };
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

function replaceFile(path, contents) {
    Files.createDirectories(path.getParent());
    const temp = Files.createTempFile(path.getParent(), 'v5-', '.tmp');
    try {
        if (typeof contents === 'string') Files.writeString(temp, contents);
        else Files.write(temp, contents);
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
    replaceFile(cleanupBackup, text);
    replaceFile(path, output);
    return true;
}

export function writeSettingsFile(name, changes) {
    if (!canSaveSettingsFile(name)) return null;

    const { path, text, data } = readDocument(name);
    const original = text === null ? null : JSON.stringify(data);
    const hasPreviousSettings = Object.keys(data).length > 0;
    // Disabled modules and optional scripts may own settings absent from this session.
    Object.keys(changes).forEach((key) => {
        const value = changes[key];
        data[key] = name === 'config.json' ? { ...(data[key] ?? {}), ...value } : value;
    });

    // A formatting-only save after an offline restore must not rotate the backup.
    if (original === JSON.stringify(data)) return data;

    const output = JSON.stringify(data, null, 2);
    const backup = backups.resolve(name);
    if (hasPreviousSettings) replaceFile(backup, text);
    else if (Object.keys(data).length && Files.notExists(backup)) replaceFile(backup, output);
    replaceFile(path, output);
    return data;
}

export function previewRestore(scope) {
    const plan = [];
    const names = scope === 'all' ? settingsFiles : ['config.json'];
    names.forEach((name) => {
        const source = scope === 'clean' ? cleanupBackup : backups.resolve(name);
        if (Files.notExists(source)) return;

        const path = directory.resolve(name);
        const text = String(Files.readString(source));
        try {
            const data = parseSettings(name, text);
            if (!Object.keys(data).length) throw new Error('Empty settings backup');
        } catch (error) {
            throw new Error(`Invalid backup ${source}: ${error}`);
        }
        const exists = !Files.notExists(path);
        if (exists && Files.mismatch(source, path) === -1) return;
        // The current file may be malformed or even contain invalid UTF-8.
        plan.push({ name, path, text, original: exists ? Files.readAllBytes(path) : null });
    });
    return plan;
}

export function restoreSettings(scope, preview) {
    const plan = previewRestore(scope);
    const unchanged =
        plan.length === preview.length &&
        plan.every(({ name, text, original }, index) => {
            const old = preview[index];
            return (
                name === old.name &&
                text === old.text &&
                (original === old.original || (original !== null && old.original !== null && Arrays.equals(original, old.original)))
            );
        });
    if (!plan.length || !unchanged) return false;

    plan.forEach(({ name, original }) => {
        if (original !== null) replaceFile(beforeRestore.resolve(name), original);
    });
    const replaced = [];
    try {
        plan.forEach((entry) => {
            replaceFile(entry.path, entry.text);
            replaced.push(entry);
        });
    } catch (error) {
        replaced.reverse().forEach(({ path, original }) => {
            try {
                if (original === null) Files.deleteIfExists(path);
                else replaceFile(path, original);
            } catch (rollbackError) {
                blockSettingsWrites();
                console.error(`V5 could not roll back ${path}:`, rollbackError);
            }
        });
        throw error;
    }
    // The old gameUnload handlers would otherwise overwrite restored keybinds and overlays.
    blockSettingsWrites();
    return true;
}

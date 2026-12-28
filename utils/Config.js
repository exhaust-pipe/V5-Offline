import { File, Files, StandardCopyOption, globalAssetsDir } from './Constants';
import { prepareSettingsBackups } from './SettingsFiles';

const SOURCE_SOUNDS_DIR = new File('./config/ChatTriggers/modules/V5/failsafes/sounds');
const DEST_SOUNDS_DIR = new File(globalAssetsDir, 'failsafes/sounds');

function organizeFailsafeSounds() {
    if (!SOURCE_SOUNDS_DIR.exists()) return;
    if (!DEST_SOUNDS_DIR.exists()) DEST_SOUNDS_DIR.mkdirs();

    const soundFiles = SOURCE_SOUNDS_DIR.listFiles();
    if (!soundFiles) return;

    for (const file of soundFiles) {
        if (file.isDirectory() || !file.getName().endsWith('.wav')) continue;

        const target = new File(DEST_SOUNDS_DIR, file.getName());
        if (target.exists() && file.length() === target.length()) continue;

        try {
            Files.copy(file.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (e) {
            console.error('V5 Asset Fixer Error: ' + e);
        }
    }
}

organizeFailsafeSounds();

const CONFIG_ROOT = 'V5Config';
const CONFIG_PATH = `./config/ChatTriggers/modules/${CONFIG_ROOT}`;

function generateJson(path, payload = []) {
    const file = new File(CONFIG_PATH, path).toPath();
    if (Files.notExists(file)) Files.writeString(file, JSON.stringify(payload, null, 4), java.nio.file.StandardOpenOption.CREATE_NEW);
}

new File('./config/ChatTriggers/modules', CONFIG_ROOT).mkdir();
try {
    prepareSettingsBackups();
} catch (error) {
    console.error('V5 could not prepare V5ConfigBackup:', error);
}

const responseMessages = ['???', 'bro wtf', 'what', 'rly', 'hmmmm', 'bro', '?', 'hello??', 'lol', 'nice bro', '...', 'omg', 'pls', 'lmfao', 'idiot', 'really'];

const manifest = {
    directories: [
        'GemstoneRoutes',
        'RoutewalkerRoutes',
        'TunnelMinerRoutes',
        'OreRoutes',
        'EtherwarpRoutes',
        'FarmingMacro',
        'Gifs',
        'Clips',
        'OverlayPositions',
        'WynnProfession',
    ],

    files: [
        ['config.json', {}],
        ['keybinds.json', {}],
        ['miningstats.json', {}],
        ['GemstoneRoutes/empty.json', {}],
        ['RoutewalkerRoutes/empty.json', {}],
        ['TunnelMinerRoutes/empty.json', {}],
        ['OreRoutes/empty.json', {}],
        ['EtherwarpRoutes/empty.json', {}],
        ['developerMode.json', { enabled: false }],
        ['responseMessages.json', responseMessages],
        ['WynnProfession/route.json', {}],
    ],
};

manifest.directories.forEach((dir) => new File(CONFIG_PATH, dir).mkdir());
manifest.files.forEach(([path, data]) => generateJson(path, data));

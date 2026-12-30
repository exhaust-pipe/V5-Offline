import { BP, Vec3d } from './Constants';
import { ClientboundSetActionBarTextPacket, ClientboundSystemChatPacket } from './Packets';
import { isSettingsFile, readSettingsFile, writeSettingsFile } from './SettingsFiles';
import { getArea } from './TabListUtils';

export const mc = Client.getMinecraft();
export const CONFIG_DIR_NAME = 'V5Config';

const configCache = new Map();
let currentSubArea = 'Unknown';
let subAreaLastChecked = 0;
let mana = null;
let vitality = null;
let vitalityBlockedUntil = 0;

const readConfig = (fileName) => {
    try {
        if (isSettingsFile(fileName)) return readSettingsFile(fileName, {});
        const content = FileLib.read(CONFIG_DIR_NAME, fileName);
        if (!content?.trim()) return {};
        return JSON.parse(content);
    } catch (error) {
        console.error(`V5 failed to read ${fileName}: ${error}\n${error.stack}`);
        return {};
    }
};

export function getConfigFile(fileName) {
    if (fileName !== 'config.json') return readConfig(fileName);

    const cached = configCache.get(fileName);
    if (cached && Date.now() - cached.timestamp < 200) return cached.data;
    const data = readConfig(fileName);
    configCache.set(fileName, { data, timestamp: Date.now() });
    return data;
}

export function getConfigFileCached(fileName, ttl = 5000) {
    const cached = configCache.get(fileName);
    if (cached && Date.now() - cached.timestamp < ttl) return cached.data;
    const data = readConfig(fileName);
    configCache.set(fileName, { data, timestamp: Date.now() });
    return data;
}

export function writeConfigFile(fileName, data) {
    try {
        if (isSettingsFile(fileName)) {
            data = writeSettingsFile(fileName, data);
            if (!data) return false;
        } else FileLib.write(CONFIG_DIR_NAME, fileName, JSON.stringify(data, null, 2), true);
        configCache.set(fileName, { data, timestamp: Date.now() });
        return true;
    } catch (error) {
        console.error(`V5 failed to save ${fileName}: ${error}\n${error.stack}`);
        return false;
    }
}

export function clearConfigCache(fileName) {
    if (fileName) configCache.delete(fileName);
    else configCache.clear();
}

export const area = getArea;
export const isSkyblock = () => ChatLib.removeFormatting(String(Scoreboard.getTitle())).includes('SKYBLOCK');

export function subArea() {
    const now = Date.now();
    if (now - subAreaLastChecked < 1000) return currentSubArea;
    subAreaLastChecked = now;
    currentSubArea = 'Unknown';

    try {
        const lines = (Scoreboard.getLines() || []).map((line) => ChatLib.removeFormatting(String(line?.getName?.() ?? line)).trim());
        for (const text of lines) {
            if (!text.includes('')) continue;
            const detected = text.split('')[1]?.trim();
            if (detected) return (currentSubArea = detected);
        }

        const riftDimension = lines.findIndex((text) => text.includes('Rift Dimension'));
        if (riftDimension !== -1) {
            const riftSubArea = lines[riftDimension + 1]?.match(/^[^A-Za-z0-9]*([A-Za-z][A-Za-z '-]*)$/)?.[1];
            if (riftSubArea && riftSubArea !== 'Motes') return (currentSubArea = riftSubArea);
        }
    } catch (error) {
        console.error('V5 Caught error' + error + error.stack);
    }
    return currentSubArea;
}

export function getDay() {
    const world = mc?.level;
    return world ? Math.floor(world.getOverworldClockTime() / 24000) : 0;
}

export const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
export const randomFloat = (min, max) => Math.random() * (max - min) + min;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const lerp = (start, end, progress) => start + (end - start) * progress;
export const distance3D = (x1, y1, z1, x2, y2, z2) => Math.hypot(x2 - x1, y2 - y1, z2 - z1);
export const distance2D = (x1, z1, x2, z2) => Math.hypot(x2 - x1, z2 - z1);

// CT can rewrap a live entity on every scan. A respawn with the same UUID must still reset tracking.
export function sameEntityInstance(first, second) {
    if (first === second) return true;
    if (!first || !second) return false;
    const a = first.toMC ? first.toMC() : first;
    const b = second.toMC ? second.toMC() : second;
    return !!a && a === b;
}

// Entity.equals compares numeric IDs, which the client can reuse after an unload.
export function isLoadedEntity(target) {
    const entity = target?.toMC ? target.toMC() : target;
    return !!entity && entity.isAlive() && World.getWorld()?.getEntity(entity.getId()) === entity;
}

export function getLoadedEntity(uuid) {
    if (!uuid) return null;
    const entity = World.getWorld()?.getEntity(uuid);
    return entity?.isAlive() ? Entity.fromMC(entity) : null;
}

export function convertToVector(input) {
    if (!input) return null;

    let coordinates;
    if (typeof input.x === 'number' && typeof input.y === 'number' && typeof input.z === 'number') {
        coordinates = [input.x, input.y, input.z];
    } else if (typeof input.x === 'function' && typeof input.y === 'function' && typeof input.z === 'function') {
        coordinates = [input.x(), input.y(), input.z()];
    } else if (Array.isArray(input) && input.length >= 3) {
        coordinates = input;
    } else if (typeof input.getX === 'function' && typeof input.getY === 'function' && typeof input.getZ === 'function') {
        coordinates = [input.getX(), input.getY(), input.getZ()];
    }

    const vector = coordinates?.slice(0, 3);
    return vector?.every(Number.isFinite) ? new Vec3d(vector[0], vector[1], vector[2]) : null;
}

export function noCollision(blockVec) {
    const world = World.getWorld();
    if (!blockVec || !world) return false;
    const position = new BP(blockVec.x, blockVec.y, blockVec.z);
    const state = world.getBlockState(position);
    return !!state && state.getCollisionShape(world, position).isEmpty();
}

export function playerIsCollided(ignoreBottomSlab = false) {
    const player = Player.getPlayer();
    const world = World.getWorld();
    if (!player || !world) return false;

    const box = player.getBoundingBox().inflate(0.01, 0, 0.01);
    const blocks = World.getBlocksInBox(
        Math.floor(box.minX),
        Math.floor(box.minY),
        Math.floor(box.minZ),
        Math.floor(box.maxX),
        Math.floor(box.maxY),
        Math.floor(box.maxZ)
    );

    for (const block of blocks) {
        if (!block?.type || block.type.getID() === 0) continue;
        const position = new BP(block.x, block.y, block.z);
        const state = world.getBlockState(position);
        const name = block.type.getRegistryName()?.toLowerCase?.();
        if (!state || !name || name.includes('carpet')) continue;
        if (ignoreBottomSlab && (name.includes('farmland') || (name.includes('slab') && state.toString().includes('type=bottom')))) continue;
        if (!state.getCollisionShape(world, position).isEmpty()) return true;
    }
    return false;
}

export function getGardenPestStatus() {
    let gardenPests = null;
    let currentPlot = null;
    let currentPlotPests = null;

    try {
        for (const line of Scoreboard.getLines() || []) {
            const text = ChatLib.removeFormatting(String(line.getName?.() ?? line)).trim();
            const isGarden = text.includes('The Garden');
            const gardenMatch = isGarden && text.match(/\bx\s*(\d+)\s*$/);
            const plotMatch = text.match(/\bPlot\s*-\s*(\d+)\b(?:.*?\bx\s*(\d+))?/);
            if (isGarden) gardenPests = Number(gardenMatch?.[1] || 0);
            if (plotMatch) {
                currentPlot = Number(plotMatch[1]);
                currentPlotPests = Number(plotMatch[2] || 0);
            }
        }
    } catch (error) {
        console.error('V5 Caught error' + error + error.stack);
    }
    return { gardenPests, currentPlot, currentPlotPests };
}

const RESOURCE_TTL_MS = 3000;
export const getCurrentMana = () => mana?.current ?? null;
export const getManaStatus = (now = Date.now()) => (mana && now - mana.at < RESOURCE_TTL_MS ? mana : null);
export const getVitalityStatus = (now = Date.now()) => (vitality && now - vitality.at < RESOURCE_TTL_MS ? vitality : null);
export const getCurrentVitality = () => getVitalityStatus()?.current ?? null;
export const checkPlayerCollision = () => playerIsCollided(false);

function resetResources() {
    mana = null;
    vitality = null;
    vitalityBlockedUntil = 0;
}

register('worldUnload', resetResources);
register('worldLoad', () => {
    resetResources();
    currentSubArea = 'Unknown';
    subAreaLastChecked = 0;
});

function readResources(text, overlay) {
    const raw = String(text).replace(/§[0-9A-FK-OR]|,/gi, '');
    const now = Date.now();
    if (overlay) {
        const mp = raw.match(/(\d+)\s*\/\s*(\d+)\s*[✎\uE003](?:\s*Mana)?(?:\s*(\d+)\s*[ʬ\uE017])?/i);
        if (mp && Number(mp[2]) > 0) mana = { current: Number(mp[1]), max: Number(mp[2]), overflow: Number(mp[3] || 0), at: now };
    }

    const failure = raw.match(/(?:not enough|insufficient|you (?:don't|do not) have enough)\s+vitality\b/i);
    if (failure && (overlay || !/[\w:]/.test(raw.slice(0, failure.index)))) {
        vitality = null;
        vitalityBlockedUntil = now + 1500;
        return;
    }
    if (!overlay) return;
    const vit = raw.match(/(\d+)\s*\/\s*(\d+)\s*\uE028/);
    if (vit) vitality = Number(vit[2]) > 0 ? { current: Number(vit[1]), max: Number(vit[2]), at: now, blockedUntil: vitalityBlockedUntil } : null;
}

// During /ct load a packet can arrive before the chained filter is installed.
register('packetReceived', (packet) => {
    if (packet instanceof ClientboundSystemChatPacket) readResources(packet.content().getString(), packet.overlay());
    else if (packet instanceof ClientboundSetActionBarTextPacket) readResources(packet.text().getString(), true);
}).setFilteredClasses([ClientboundSystemChatPacket, ClientboundSetActionBarTextPacket]);

// Compatibility facade for Offline modules that still use Utils.* while 5.2 code uses named exports.
export const Utils = {
    configName: CONFIG_DIR_NAME,
    getConfigFile,
    getConfigFileCached,
    writeConfigFile,
    clearConfigCache,
    area,
    isSkyblock,
    subArea,
    getDay,
    randomInt,
    randomFloat,
    clamp,
    lerp,
    distance3D,
    distance2D,
    convertToVector,
    noCollision,
    playerIsCollided,
    getGardenPestStatus,
    getCurrentMana,
    getManaStatus,
    getCurrentVitality,
    getVitalityStatus,
    checkPlayerCollision,
    openBrowser: () => {},
};

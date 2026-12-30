import { finiteNumber } from './NumberUtils';

const DECAY_MS = 10000;
const roundIntensity = (value) => Math.max(0, Math.round(value * 10) / 10);

export function resetMacroIntensity(macro) {
    macro.lobbyIntensity = 0;
    macro.exitIntensity = 0;
    macro.nextDecay = Date.now() + DECAY_MS;
}

export function isDirectExit(event) {
    return event?.scope === 'global' && (event.type === 'Item Change' || event.type === 'Slot Change');
}

export function isMovementCorrection(event) {
    return (
        event.scope === 'global' && !event.infoOnly && event.intensity > 0 && (event.type === 'TP' || event.type === 'Rotation' || event.type === 'Velocity')
    );
}

export function updateMacroIntensity(macro, event, deathBucket = 'exit') {
    const now = Date.now();
    if (now >= macro.nextDecay) {
        const intervals = Math.floor((now - macro.nextDecay) / DECAY_MS) + 1;
        const decay = intervals * macro.intensityDecay;
        macro.lobbyIntensity = roundIntensity(macro.lobbyIntensity - decay);
        macro.exitIntensity = roundIntensity(macro.exitIntensity - decay);
        macro.nextDecay += intervals * DECAY_MS;
    }
    const intensity = finiteNumber(event?.intensity);
    if (event?.scope !== 'global' || event.infoOnly || intensity <= 0 || isDirectExit(event)) return;
    const death = event.type === 'Repeated Death';
    if (event.type === 'Chat Mention' || event.type === 'Player Grief' || (death && deathBucket === 'lobby')) {
        macro.lobbyIntensity = roundIntensity(macro.lobbyIntensity + intensity);
    } else if (isMovementCorrection(event) || (death && deathBucket === 'exit')) {
        macro.exitIntensity = roundIntensity(macro.exitIntensity + intensity);
    }
}

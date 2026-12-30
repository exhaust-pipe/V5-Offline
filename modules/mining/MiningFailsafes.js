import { isDirectExit } from '../../utils/MacroIntensity';

export function isMiningFailure(event) {
    if (event.infoOnly) return false;
    if (event.scope === 'global') return isDirectExit(event) || (event.type === 'Repeated Death' && event.details.count >= 3);
    return event.type === 'Blocks Not Breaking' || (event.type === 'GUI Open' && event.details.timedOut);
}

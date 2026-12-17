import { chatFailsafe } from '../utils/Chat';
import { System } from '../utils/Constants';
import { getCorrectionLag } from '../utils/player/ServerInfo';

const ms = (value) => (Number.isFinite(value) ? Math.round(value) + 'ms' : 'n/a');
const debug = (message) => chatFailsafe(`&b[Debug] &7${message}`, false);

function showTiming(lag, now) {
    const { ping, pending, lastTickMs, tps, avgPing } = lag;
    const rtt = ping ? `${ms(ping.ms)} ${pending ? 'pending' : ms(now - ping.end) + ' ago'}` : 'n/a';
    const instant = lastTickMs > 0 ? Math.min(20, 1000 / lastTickMs).toFixed(1) : 'n/a';
    debug(
        `Ping ${rtt}, baseline ${ms(ping?.baseline)}, excess ${ms(ping?.excess)}, avg ${ms(avgPing)} | last tick ${ms(lastTickMs)}, TPS ${instant}, smoothed ${tps ?? 'n/a'}`
    );
}

export function showTriggerDebug(event, settings) {
    const now = System.nanoTime() / 1_000_000;
    debug(`${event.type} | intensity +${event.intensity} | no rollback adjustment`);
    showTiming(getCorrectionLag(now, settings.lagGapRange, settings.rollbackWindowMs), now);
}

export function showCorrectionDebug(correction, recovered, confidence, base, intensity) {
    const { type, receivedAt, settings, rollback } = correction;
    const { lag, match, ageMs, error, angleError, samples, reason } = rollback;
    const { tick, expired, strength, source } = lag;
    const { low, high } = settings.lagGapRange;
    const gap = expired ?? tick;
    const age = gap && gap.end < receivedAt ? ` (${ms(receivedAt - gap.end)} ago)` : '';
    let pose = '';
    if (ageMs) {
        const angle = Number.isFinite(angleError) ? angleError.toFixed(2) + '°' : 'n/a';
        const position = type === 'TP' ? error.toFixed(3) + ' blocks, ' : '';
        pose = ` | pose ${ms(ageMs)} ago, error ${position}${angle}`;
    }
    const change = type === 'TP' ? correction.distance.toFixed(2) + ' blocks' : (correction.yawDiff + correction.pitchDiff).toFixed(2) + '°';
    debug(`${type} ${change} | ${reason} | score ${confidence.toFixed(3)} | intensity ${base} -> ${intensity}`);
    showTiming(lag, receivedAt);
    debug(
        `Tick gap ${ms(gap?.ms)}${age}, baseline ${ms(gap?.baseline)}, scaled ${ms(gap?.normalized)} | range ${low}-${high}ms, window ${ms(settings.rollbackWindowMs)}`
    );
    debug(`${source} strength ${strength.toFixed(2)} | recovered ${recovered} | sent ${samples}${pose} | match ${match.toFixed(2)}`);
}

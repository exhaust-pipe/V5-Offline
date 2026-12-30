import { getServerInfo } from '../../../utils/player/ServerInfo';
import { THERMO_RADIUS } from './AtonedHorrorMovement';

const round = (value) => Math.round(value * 100) / 100;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function p95(samples) {
    if (!samples.length) return null;
    samples.sort((a, b) => a - b);
    return round(samples[Math.ceil(samples.length * 0.95) - 1]);
}

export class AtonedHorrorStats {
    constructor(enhanced, healing) {
        this.enhanced = enhanced;
        this.healing = healing;
        this.attempts = 0;
        this.deaths = 0;
        this.fight = null;
    }

    get summary() {
        return `${this.deaths}/${this.attempts} deaths`;
    }

    begin() {
        if (this.fight && this.fight.failedAt) this.write('failure', this.fight.failedAt);
        if (this.fight) return;
        this.attempts++;
        this.fight = {
            startedAt: Date.now(),
            enhanced: this.enhanced,
            healing: this.healing,
            thermo: false,
            minHp: null,
            diagnosticTicks: {},
            exposures: [],
            tail: [],
            timings: [],
        };
    }

    sample(now, player, risk, center, state, health, reason, elapsedMs) {
        const fight = this.fight;
        if (!fight || fight.failedAt) return;
        const ms = now - fight.startedAt;
        const keys = ['w', 'a', 's', 'd'].filter((key) => Client.isKeyDown(key)).join('');
        const blast = center ? distance(player, center) : null;
        const hp = Number.isFinite(health) ? round(health * 100) : null;
        if (fight.takeoverMs === undefined) {
            fight.takeoverMs = ms;
            fight.startXYZ = [round(player.x), round(player.y), round(player.z)];
        }
        if (hp !== null && (fight.minHp === null || hp < fight.minHp)) fight.minHp = hp;
        if (center) fight.thermo = true;
        if (Number.isFinite(elapsedMs)) fight.timings.push(elapsedMs);
        const counts = fight.diagnosticTicks;
        if (state === 'BLOCKED' || state === 'RETRY_ESCAPE') counts[state] = (counts[state] || 0) + 1;
        if (reason) counts[reason] = (counts[reason] || 0) + 1;

        const danger = risk >= 2 || (center && blast < THERMO_RADIUS);
        if (danger && !fight.exposure) {
            fight.origin = player;
            fight.exposure = { ms, risk: Math.floor(risk), blast: center ? round(blast) : null, inputMs: null, movedMs: null, cleared: false };
            fight.exposures.push(fight.exposure);
        }
        const exposure = fight.exposure;
        if (exposure) {
            exposure.durationMs = ms - exposure.ms;
            if (danger && keys) exposure.inputMs ??= exposure.durationMs;
            if (distance(player, fight.origin) >= 0.2) exposure.movedMs ??= exposure.durationMs;
            if (!danger) {
                exposure.cleared = true;
                fight.exposure = null;
            }
        }
        fight.tail.push({
            ms,
            xyz: [round(player.x), round(player.y), round(player.z)],
            hp,
            risk: round(risk),
            blast: center ? round(blast) : null,
            state,
            keys,
            reason,
        });
        while (fight.tail.length && fight.tail[0].ms < ms - 5000) fight.tail.shift();
    }

    finish(outcome) {
        const fight = this.fight;
        if (fight?.failedAt && outcome === 'interrupted') return this.write('failure', fight.failedAt);
        if (!fight || (fight.failedAt && outcome !== 'death')) return;
        // Failure chat can precede both death chat and the first dead tick.
        if (outcome === 'failure') {
            fight.failedAt = Date.now();
            Client.scheduleTask(20, () => {
                if (this.fight === fight) this.write('failure', fight.failedAt);
            });
        } else this.write(outcome, Date.now());
    }

    write(outcome, endedAt) {
        const { timings, exposure, origin, failedAt, ...record } = this.fight;
        this.fight = null;
        if (outcome === 'death') this.deaths++;
        try {
            record.outcome = outcome;
            record.durationMs = endedAt - record.startedAt;
            record.tail = record.tail.filter((sample) => sample.ms >= record.durationMs - 5000);
            if (exposure) exposure.durationMs = record.durationMs - exposure.ms;
            record.exposureP95Ms = p95(record.exposures.map((entry) => entry.durationMs));
            record.decisionP95Ms = p95(timings);
            record.server = getServerInfo();
            FileLib.append('V5Config', 'ZombieT5.jsonl', JSON.stringify(record) + '\n');
        } catch (error) {
            console.error('Could not write Zombie T5 diagnostics: ' + error);
        }
    }
}

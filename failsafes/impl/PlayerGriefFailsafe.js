import { MacroState } from '../../utils/MacroState';
import PathConfig from '../../utils/pathfinder/PathConfig';
import { Failsafe } from '../Failsafe';
import FailsafeUtils from '../FailsafeUtils';

class PlayerGriefFailsafe extends Failsafe {
    constructor() {
        super();
        this.detectionWindows = new Map();
        register('tick', () => {
            if (
                !this.isActive() ||
                this.disabled ||
                !World.isLoaded() ||
                !Player.asPlayerMP() ||
                !FailsafeUtils.isEnabled('Player Grief') ||
                this.isNearWarpPoint()
            ) {
                this.detectionWindows.clear();
                return;
            }
            this.checkPlayers(Date.now());
        });
    }

    reset() {
        super.reset();
        this.detectionWindows.clear();
    }

    isNearWarpPoint() {
        const px = Player.getX();
        const py = Player.getY();
        const pz = Player.getZ();
        return PathConfig.WARP_POINTS_DATA.some((warp) => {
            const dx = warp.x - px;
            const dy = warp.y - py;
            const dz = warp.z - pz;
            return dx * dx + dy * dy + dz * dz <= 25;
        });
    }

    checkPlayers(now) {
        const { playerProximityDistance: maxDistance, ignoredPlayers } = FailsafeUtils.settings;
        const maxDistanceSq = maxDistance * maxDistance;
        const px = Player.getX();
        const py = Player.getY();
        const pz = Player.getZ();
        const selfName = Player.getName();
        const playerBox = Player.getPlayer().getBoundingBox();
        const seen = new Set();

        World.getAllPlayers().forEach((player) => {
            const playerName = player.getName();
            if (playerName === selfName || player.getUUID()?.version() === 2) return;
            if (ignoredPlayers.has(playerName.toLowerCase())) return;

            const lx = player.getX();
            const ly = player.getY();
            const lz = player.getZ();

            const dx = lx - px;
            const dy = ly - py;
            const dz = lz - pz;
            const distanceSq = dx * dx + dy * dy + dz * dz;
            const inside = playerBox.intersects(player.toMC().getBoundingBox());
            const kind = inside ? 'inside' : distanceSq <= maxDistanceSq ? 'nearby' : null;
            if (!kind) return;

            const id = player.getUUID().toString();
            seen.add(id);
            let window = this.detectionWindows.get(id);
            if (!window || window.kind !== kind || !window.runs.some((run) => MacroState.isCurrentRun(run))) {
                window = { kind, due: now + (inside ? 500 : 3000), runs: MacroState.getFailsafeRuns() };
                this.detectionWindows.set(id, window);
            }
            if (now < window.due) return;
            const distance = Math.sqrt(distanceSq);
            FailsafeUtils.reportTrigger({
                runs: window.runs,
                type: 'Player Grief',
                reason: inside ? `${playerName} is standing inside you!` : `${playerName} is ${distance.toFixed(1)} blocks away from you!`,
                intensity: inside ? 120 : 20,
                details: { kind, playerId: id, playerName, distance },
            });
            window.due = now + (inside ? 5500 : 6000);
            window.runs = MacroState.getFailsafeRuns();
        });
        for (const id of this.detectionWindows.keys()) if (!seen.has(id)) this.detectionWindows.delete(id);
    }
}

export default new PlayerGriefFailsafe();

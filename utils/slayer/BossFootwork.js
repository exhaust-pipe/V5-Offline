import { DataComponents, Vec3d } from '../Constants';
import { currentDeployable } from './SlayerDeployable';
import { MAX_DROP, movementDirections, scanGround, stepTurn, stride, WALK } from './SlayerMovement';
import { isLineClear } from './SlayerTerrain';

const SNEAKING_SPEED = net.minecraft.world.entity.ai.attributes.Attributes.SNEAKING_SPEED;
const EXIT_LENGTH = 1.6;
const TAP_COST = 0.03;
const WALK_TAP = 0.1 / (1 - 0.91 * 0.6);

// Space is measured from the nearest face at normal reach. A clear shot or a stable swing can outweigh it.
const PROFILES = {
    Zombie: { ticks: 6, space: 1.8, close: 1.4, follow: 0.18, turn: 0.4 },
    Spider: { ticks: 4, space: 1.55, close: 1.6, follow: 0.25, turn: 0.6 },
    Wolf: { ticks: 3, space: 1.2, close: 0.8, follow: 0.45, turn: 1.2 },
    Enderman: { ticks: 4, space: 1.6, close: 1.1, follow: 0.22, turn: 0.9 },
    Hitshield: { ticks: 3, space: 1.3, close: 0.9, follow: 0.5, turn: 1.1 },
    Bow: { ticks: 6, space: 3.5, close: 1, follow: 0, turn: 1.5 },
};

function forecast(player, boss, mode, reach, vx, vz, previous, drop) {
    const profile = PROFILES[mode] || PROFILES.Zombie;
    const { ticks } = profile;
    const x = player.getX();
    const z = player.getZ();
    const eyeY = player.getEyePosition().y();
    const bounds = boss.getBoundingBox();
    const halfX = (bounds.maxX - bounds.minX) / 2;
    const halfZ = (bounds.maxZ - bounds.minZ) / 2;
    const dx = x - (bounds.minX + halfX);
    const dz = z - (bounds.minZ + halfZ);
    const gap = Math.hypot(dx, dz);
    const pounce = mode === 'Spider' && !boss.onGround() && gap ? Math.max(0, (vx * dx + vz * dz) / gap) : 0;
    const width = halfX + player.getBbWidth() / 2;
    const height = mode === 'Bow' ? player.getY() - boss.getY() : Math.max(0, bounds.minY - eyeY, eyeY - bounds.maxY);
    const horizontalReach = Math.sqrt(Math.max(0, reach * reach - height * height));
    const space = mode === 'Bow' ? profile.space : (profile.space * horizontalReach) / 3;
    const world = World.getWorld();
    const friction = world.getBlockState(player.getBlockPosBelowThatAffectsMyMovement()).getBlock().getFriction();
    const drag = 0.91 * friction;
    const acceleration = player.getSpeed() * (0.6 / friction) ** 3;
    let scale = 0.98;
    if (player.isUsingItem() && !player.isPassenger()) {
        scale *= player.getUseItem().getOrDefault(DataComponents.USE_EFFECTS, net.minecraft.world.item.component.UseEffects.DEFAULT).speedMultiplier();
    }
    if (player.isMovingSlowly()) scale *= player.getAttributeValue(SNEAKING_SPEED);
    const straight = acceleration * Math.min(1, scale);
    const diagonal = acceleration * Math.min(1, scale * Math.SQRT2);
    // A diagonal tap can carry us past a brief change of course. Keep the full forecast for reach, sight and terrain.
    const tapDistance = diagonal / (1 - drag);
    const lead = (WALK_TAP / Math.max(WALK_TAP, tapDistance)) ** 2;
    const margin = Math.min(0.5, Math.max(0, tapDistance - WALK_TAP) / 2);
    const motionX = Player.getMotionX();
    const motionZ = Player.getMotionZ();
    const preferredTurn = previous && stepTurn(previous.x, previous.z, previous.turn);
    const box = bounds.move(vx * ticks, 0, vz * ticks);
    const aim = mode === 'Bow' ? box.getBottomCenter() : boss.getEyePosition().add(vx * ticks, 0, vz * ticks);
    const center = box.getCenter();
    const feet = player
        .getBoundingBox()
        .deflate(0.2, 0, 0.2)
        .setMinY(player.getY() - Math.max(0.65, drop))
        .setMaxY(player.getY() + player.maxUpStep());
    const supported = (x, z) => !world.noBlockCollision(player, feet.move(x, 0, z));

    function edgeCost({ stopX, stopZ }) {
        if (!supported(stopX, stopZ)) return Infinity;
        const rx = dx + stopX - vx * ticks;
        const rz = dz + stopZ - vz * ticks;
        const scale = 0.7 / Math.max(0.01, Math.hypot(rx, rz));
        const sx = rx * scale;
        const sz = rz * scale;
        let cost = 0;
        // A hit can carry the player over two blocks. Prefer turning inward while there is still room to strafe.
        for (let i = 1; i <= 3; i++) {
            if (!supported(stopX + sx * i, stopZ + sz * i)) {
                cost = 4 / (i * i);
                break;
            }
        }
        if (!supported(stopX + sx - sz * 2, stopZ + sz + sx * 2)) cost += 0.6;
        if (!supported(stopX + sx + sz * 2, stopZ + sz - sx * 2)) cost += 0.6;
        return cost;
    }

    function sightCost(step) {
        if (!vx && !vz && !step.x && !step.z) return 0;
        const eye = new Vec3d(x + step.x, eyeY, z + step.z);
        const clear = (point) => isLineClear(eye, box.clip(eye, point).orElse(point), player);
        return clear(aim) || clear(center) ? 0 : 2;
    }

    function faceDistance(px, pz) {
        const ax = Math.abs(px) - halfX;
        const az = Math.abs(pz) - halfZ;
        return Math.hypot(Math.max(0, ax), Math.max(0, az)) + Math.min(0, Math.max(ax, az));
    }

    function cost(px, pz, t) {
        const rx = px - vx * t;
        const rz = pz - vz * t;
        const distance = mode === 'Bow' ? Math.hypot(rx, rz) : faceDistance(rx, rz);
        const lost = Math.max(0, distance - horizontalReach + 0.15);
        const sx = px - vx * t * lead;
        const sz = pz - vz * t * lead;
        const error = (lead === 1 && mode !== 'Bow' ? distance : faceDistance(sx, sz)) - space;
        const drift = Math.max(0, Math.abs(error) - margin);
        const radius = Math.hypot(sx, sz);
        const angle = gap ? 1 - (sx * dx + sz * dz) / (gap * Math.max(0.01, radius)) : 0;
        const crossing = pounce ? Math.max(0, width - Math.abs(px * vz - pz * vx) / Math.hypot(vx, vz)) : 0;
        return drift * drift * (error < 0 ? profile.close : profile.follow) + 12 * lost * lost + profile.turn * angle + pounce * crossing * crossing;
    }

    function simulate(dir, press) {
        const input = dir && dir.turn % 90 !== 0 ? diagonal : straight;
        let mx = motionX;
        let mz = motionZ;
        let px = 0;
        let pz = 0;
        let score = 0;
        // A reversal or strafe can clip a corner even when the straight line to the stop is clear.
        const turning = press > 1 && (mx * dir.x + mz * dir.z < 0 || Math.abs(mx * dir.z - mz * dir.x) > 0.02);
        const bends = turning ? [] : null;
        for (let t = 1; t <= ticks; t++) {
            if (t <= press) {
                mx += dir.x * input;
                mz += dir.z * input;
            }
            px += mx;
            pz += mz;
            if (turning && t < press) bends.push({ x: px, z: pz });
            mx *= drag;
            mz *= drag;
            score += cost(dx + px, dz + pz, t);
        }
        // Releasing the key still leaves the rest of the braking distance, especially on ice.
        const stopX = px + mx / (1 - drag);
        const stopZ = pz + mz / (1 - drag);
        score = score / ticks + 0.5 * cost(dx + stopX, dz + stopZ, ticks);
        if (dir) {
            score += (TAP_COST + 0.005 * (press - 1)) * (straight ? input / straight : 1);
            if (previous) {
                score += 0.07 * (1 - dir.x * previous.x - dir.z * previous.z);
                if (dir.turn !== preferredTurn) score += 0.01;
            }
        }
        return { dir, press, score, x: px, z: pz, stopX, stopZ, bends };
    }

    return { ticks, simulate, sightCost, edgeCost, supported };
}

export class BossFootwork {
    constructor(config, terrain) {
        this.config = config;
        this.terrain = terrain;
        this.reset();
    }

    reset() {
        this.sample = null;
        this.vx = 0;
        this.vz = 0;
        this.dampUntil = 0;
        this.resetSteps();
    }

    resetSteps() {
        this.mode = null;
        this.safeStep = null;
        this.retreat = null;
        this.previous = null;
        this.progress = null;
        this.blocked = [];
        this.detour = null;
        this.nextSearch = 0;
        this.backingUp = false;
        this.needsSpace = false;
    }

    observe(boss) {
        const player = Player.getPlayer();
        const tick = player.tickCount;
        const last = this.sample;
        if (last && last.tick === tick) return;
        const next = { tick, x: boss.getX(), y: boss.getY(), z: boss.getZ(), hurt: boss.hurtTime, px: player.getX(), pz: player.getZ() };
        if (last) {
            const dx = next.x - last.x;
            const dz = next.z - last.z;
            if (tick !== last.tick + 1 || Math.hypot(dx, dz) > 0.8 || Math.abs(next.y - last.y) > 1.5 || Math.hypot(next.px - last.px, next.pz - last.pz) > 2) {
                this.reset();
            } else {
                // A hit can reverse the boss briefly. Do not extrapolate its knockback as a charge.
                if (next.hurt > last.hurt) this.dampUntil = tick + 3;
                this.vx = tick < this.dampUntil ? 0 : 0.5 * (this.vx + dx);
                this.vz = tick < this.dampUntil ? 0 : 0.5 * (this.vz + dz);
            }
        }
        this.sample = next;
    }

    checkProgress(player, tick) {
        this.blocked = this.blocked.filter((dir) => tick < dir.until);
        const last = this.progress;
        if (!last) return;
        const { x, z, tap } = last.dir;
        const advance = (player.getX() - last.x) * x + (player.getZ() - last.z) * z;
        const expected = tap.stopX * x + tap.stopZ * z;
        if (advance >= Math.min(0.1, Math.max(0.01, expected))) this.progress = null;
        else if (tick - last.tick >= (player.horizontalCollision ? 2 : 5)) {
            // Sneaking and entity collisions can stop a stride that passed the block checks.
            this.blocked.push({ x, z, until: tick + 10 });
            this.detour = null;
            this.previous = null;
            this.progress = null;
        }
    }

    canWalk(player, dir, length, start = null) {
        return stride(player, dir.x, dir.z, length, 0.65, false, this.safeStep, start) === WALK;
    }

    findDetour(player, position, entries, options, tick, area) {
        if (tick < this.nextSearch) return null;
        this.nextSearch = tick + 4;
        const y = player.getY();
        let best = null;
        for (const entry of entries) {
            if (entry.away >= -0.25) continue;
            for (const length of [0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4]) {
                const x = player.getX() + entry.x * length;
                const z = player.getZ() + entry.z * length;
                const dx = x - position.x;
                const dz = z - position.z;
                const gap = Math.hypot(dx, dz);
                // A turn inside the boss's hitbox leaves us pushing against it.
                if (gap < this.turnGap || !this.canWalk(player, entry, length)) break;
                // Check the way out from the turning point before giving up any distance.
                for (const exit of options) {
                    if (entry.x * exit.x + entry.z * exit.z < -0.01 || dx * exit.x + dz * exit.z < -0.25 * gap) continue;
                    const penalty = area ? area.penalty(x + exit.x * EXIT_LENGTH, y, z + exit.z * EXIT_LENGTH) : 0;
                    const score = Math.hypot(dx + exit.x * EXIT_LENGTH, dz + exit.z * EXIT_LENGTH) - length * 0.25 - penalty;
                    if (best && score <= best.score) continue;
                    if (!this.canWalk(player, exit, EXIT_LENGTH, { x, z })) continue;
                    best = { x, z, entry, exit, score, until: tick + 40 };
                }
            }
        }
        return best;
    }

    followDetour(player, options, gap, tick) {
        const plan = this.detour;
        if (tick >= plan.until) return null;
        const dx = player.getX() - plan.x;
        const dz = player.getZ() - plan.z;
        const remaining = -(dx * plan.entry.x + dz * plan.entry.z);
        if (remaining <= 0 || gap < this.turnGap) plan.turning = true;
        if (plan.turning && dx * plan.exit.x + dz * plan.exit.z >= 1.2) return null;
        const heading = plan.turning ? plan.exit : plan.entry;
        const length = plan.turning ? 0.35 : Math.min(0.35, remaining);
        // The camera follows the boss, so a held key would curve back into the corner.
        const alignment = (dir) => dir.x * heading.x + dir.z * heading.z;
        return options
            .filter((dir) => alignment(dir) > 0.65 && (!plan.turning || dir.away >= -0.25))
            .sort((a, b) => alignment(b) - alignment(a))
            .find((dir) => this.canWalk(player, dir, length));
    }

    canTravel(player, plan, drop) {
        let x = 0;
        let z = 0;
        const walkTo = (endX, endZ) => {
            const dx = endX - x;
            const dz = endZ - z;
            const length = Math.hypot(dx, dz);
            if (length < 0.001) return true;
            const dir = { x: dx / length, z: dz / length };
            const start = x || z ? { x: player.getX() + x, z: player.getZ() + z } : null;
            if (this.canWalk(player, dir, length, start)) return true;
            return !plan.bends && drop > 0.65 && scanGround(dir, Math.max(1.2, length), this.safeStep, drop);
        };
        if (plan.bends) {
            for (const point of plan.bends) {
                if (!walkTo(point.x, point.z)) return false;
                x = point.x;
                z = point.z;
            }
        }
        return walkTo(plan.stopX, plan.stopZ);
    }

    plan(target, position, gap, mode, reach, canShoot = null) {
        const player = Player.getPlayer();
        const tick = player.tickCount;
        const now = Date.now();
        if (mode !== this.mode || tick !== this.lastTick + 1) {
            this.resetSteps();
            this.mode = mode;
            this.reactAt = now + this.config.clickDelay();
        }
        this.lastTick = tick;
        this.backingUp = false;
        this.needsSpace = false;
        if (!player.onGround()) {
            this.detour = null;
            return null;
        }
        this.checkProgress(player, tick);
        const boss = target.toMC();
        const sneak = this.config.sneak;
        this.safeStep = (point) => this.terrain.safeStep(point) && (canShoot ? canShoot(point) : !sneak || this.terrain.canSeeWhileSneaking(boss, point));
        this.turnGap = (player.getBbWidth() + boss.getBbWidth()) / 2;
        const x = player.getX();
        const y = player.getY();
        const z = player.getZ();
        const awayX = (x - position.x) / Math.max(0.01, gap);
        const awayZ = (z - position.z) / Math.max(0.01, gap);
        const drop = sneak || Player.isSneaking() ? 0 : Math.min(MAX_DROP, y - position.y);
        const { ticks, simulate, sightCost, edgeCost, supported } = forecast(player, boss, mode, reach, this.vx, this.vz, this.previous, drop);
        const hold = simulate(null, 0);
        const edge = edgeCost(hold);
        if (now < this.reactAt && !edge) return null;
        const area = this.config.deploy && currentDeployable(now);
        const bias = (step) => (area ? area.penalty(x + step.stopX, y, z + step.stopZ) : 0);
        let score = this.canTravel(player, hold, drop) ? hold.score + sightCost(hold) + edge + bias(hold) : Infinity;
        if (score <= TAP_COST) {
            this.detour = null;
            return null;
        }
        const options = movementDirections().filter((dir) => !this.blocked.some((blocked) => dir.x * blocked.x + dir.z * blocked.z > 0.85));
        const plans = [];
        for (const dir of options) {
            dir.away = dir.x * awayX + dir.z * awayZ;
            const tap = simulate(dir, 1);
            dir.tap = { stopX: tap.stopX, stopZ: tap.stopZ };
            plans.push(tap, simulate(dir, Math.ceil(ticks / 2)), simulate(dir, ticks));
        }
        plans.sort((a, b) => a.score - b.score);
        const best = plans[0];
        this.backingUp = !!best && best.score < hold.score && best.dir.away > 0.1;
        this.needsSpace = this.backingUp && best.press === ticks;
        let step = null;
        let blockedRetreat = this.backingUp;
        const safeTap = (dir) => {
            if (dir.safe === undefined) dir.safe = supported(dir.tap.stopX, dir.tap.stopZ) && this.canTravel(player, dir.tap, drop);
            return dir.safe;
        };
        // Coverage can break a tie between safe steps, but cannot trigger a retreat warp.
        for (const plan of plans) {
            if (plan.score >= score) break;
            const adjusted = plan.score + bias(plan);
            if (adjusted >= score && !(blockedRetreat && plan.dir.away > 0.1)) continue;
            if (!safeTap(plan.dir) || (plan.press > 1 && !this.canTravel(player, plan, drop))) continue;
            if (plan.dir.away > 0.1) blockedRetreat = false;
            if (adjusted >= score) continue;
            const landing = adjusted + edgeCost(plan);
            if (landing >= score) continue;
            const cost = landing + sightCost(plan);
            if (cost < score) {
                step = plan.dir;
                score = cost;
            }
        }
        if (!blockedRetreat || step) this.detour = null;
        else {
            this.needsSpace = true;
            const entries = options.filter(safeTap);
            step = this.detour && this.followDetour(player, entries, gap, tick);
            if (!step) {
                this.detour = this.findDetour(player, position, entries, options, tick, area);
                step = this.detour?.entry;
            }
        }
        return step;
    }

    move(step) {
        this.terrain.move(step);
        if (!step) {
            if (this.previous && Player.getMotionX() * this.previous.x + Player.getMotionZ() * this.previous.z < 0.01) this.previous = null;
            this.progress = null;
            return;
        }
        this.previous = step;
        const dir = this.progress?.dir;
        if (!dir || dir.x * step.x + dir.z * step.z < 0.85) {
            this.progress = { x: Player.getX(), z: Player.getZ(), tick: this.lastTick, dir: step };
        }
        this.retreat = step.away > 0.1 ? { x: step.x, z: step.z, outOfReachSince: null } : null;
    }
}

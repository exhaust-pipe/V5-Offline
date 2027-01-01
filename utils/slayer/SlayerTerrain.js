import { Blocks, ClipContext, StainedGlassPaneBlock, Vec3d } from '../Constants';
import { clamp } from '../Utils';
import { BLOCKED, clipMotion, JUMP, MAX_DROP, movementDirections, scanGround, setStepKeys, stepTurn, stride, WALK } from './SlayerMovement';

const CROUCHING = net.minecraft.world.entity.Pose.CROUCHING;
const STANDING = net.minecraft.world.entity.Pose.STANDING;
const VIEW_STEPS = [0.15, 0.35, 0.65, 1.2];
const SLIDE_STEPS = [...VIEW_STEPS, 1.6];

export function isLineClear(eye, aim, player = Player.getPlayer()) {
    const hit = World.getWorld().clip(new ClipContext(eye, aim, ClipContext.Block.COLLIDER, ClipContext.Fluid.NONE, player));
    return String(hit.getType()) === 'MISS';
}

export function setSneak(pressed) {
    // With toggle sneak, another press flips the state and releasing the key alone does nothing.
    if (pressed && Client.isKeyDown('shift')) return;
    Client.setKey('shift', pressed);
    if (!pressed && Client.isKeyDown('shift')) Client.getMinecraft().options.keyShift.setDown(true);
}

export class SlayerTerrain {
    constructor(safeStep) {
        this.safeStep = safeStep;
        this.reset();
    }

    reset() {
        this.paneExit = null;
        this.retryPathAt = 0;
        this.airborneSince = null;
        this.takeoff = null;
    }

    move(step, sprint = false, jump = false) {
        this.airborneSince = null;
        this.takeoff = jump ? { ...step, tick: Player.getPlayer().tickCount } : null;
        setStepKeys(step?.turn ?? null, sprint, jump);
    }

    hold() {
        this.move(null);
    }

    eye(sneak, point = { x: Player.getX(), y: Player.getY(), z: Player.getZ() }) {
        return new Vec3d(point.x, point.y + Player.getPlayer().getEyeHeight(sneak ? CROUCHING : STANDING), point.z);
    }

    canSeeWhileSneaking(boss, point) {
        return isLineClear(this.eye(true, point), boss.getEyePosition());
    }

    hit(target, reach, eye, checkAim = null) {
        const boss = target.toMC ? target.toMC() : target;
        const box = boss.getBoundingBox();
        const distance = Math.sqrt(box.distanceToSqr(eye));
        if (distance > reach) return null;
        if (checkAim && checkAim()) return { distance, aimed: true };
        const player = Player.getPlayer();
        const world = World.getWorld();
        const head = boss.getEyePosition();
        if (eye.distanceTo(head) <= reach) {
            const block = world.clip(new ClipContext(eye, head, ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, player));
            if (String(block.getType()) === 'MISS') return world.noBlockCollision(boss, box) ? { distance } : { distance, aim: head };
        }
        const { minX, maxX, minZ, maxZ } = box.deflate(0.06, 0, 0.06);
        const nearX = clamp(eye.x(), minX, maxX);
        const nearZ = clamp(eye.z(), minZ, maxZ);
        // A wall can hide the nearest column while leaving either edge of a facing side exposed.
        const columns = [[nearX, nearZ]];
        if (nearZ === minZ || nearZ === maxZ) {
            if (nearX !== minX) columns.push([minX, nearZ]);
            if (nearX !== maxX) columns.push([maxX, nearZ]);
        }
        if (nearX === minX || nearX === maxX) {
            if (nearZ !== minZ) columns.push([nearX, minZ]);
            if (nearZ !== maxZ) columns.push([nearX, maxZ]);
        }
        for (const [x, z] of columns) {
            for (let y = box.maxY - 0.06; y > box.minY; y -= 0.3) {
                const point = new Vec3d(x, y, z);
                // Aim inside the box for stable rotation, but only the ray up to first contact must be clear.
                const entry = box.clip(eye, point).orElse(point);
                if (eye.distanceTo(entry) > reach) continue;
                const hit = world.clip(new ClipContext(eye, entry, ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, player));
                if (String(hit.getType()) === 'MISS') return { distance, aim: point };
            }
        }
        return null;
    }

    stepIntoView(target, sneak, reach, options) {
        const step = this.findViewStep(target, sneak, reach, options);
        if (!step) return false;
        this.move(step);
        return true;
    }

    findViewStep(target, sneak, reach, { blocker = null, slide = false, distances, canHit = null } = {}) {
        const player = Player.getPlayer();
        const entity = target.toMC ? target.toMC() : target;
        const box = entity.getBoundingBox();
        if (!player.onGround()) return false;
        const gap = Math.sqrt(box.distanceToSqr(player.getEyePosition())) - reach;
        if (gap > 0 && !slide) return false;
        const options = movementDirections();
        const steps = distances ?? (slide ? SLIDE_STEPS : VIEW_STEPS);
        for (const distance of steps) {
            if (distance < gap) continue;
            for (const dir of options) {
                let dx = dir.x * distance;
                let dz = dir.z * distance;
                if (slide) {
                    // The near face can be in reach before a visible hit point is, so keep sliding along the wall.
                    const delta = clipMotion(player, new Vec3d(dx, 0, dz));
                    dx = delta.x();
                    dz = delta.z();
                    if (!dx && !dz) continue;
                }
                const point = { x: player.getX() + dx, y: player.getY(), z: player.getZ() + dz };
                const eye = this.eye(sneak, point);
                // A visible corner of the melee hitbox can still leave the bow's target behind a block.
                if (canHit) {
                    if (!canHit(eye)) continue;
                } else {
                    const hit = this.hit(target, reach, eye);
                    if (!hit) continue;
                    if (blocker && (blocker.contains(eye) || blocker.clip(eye, hit.aim || entity.getEyePosition()).isPresent())) continue;
                }
                if (stride(player, dx / distance, dz / distance, distance, 0.65, false, this.safeStep) !== WALK) continue;
                return { ...point, turn: dir.turn };
            }
        }
        return false;
    }

    followOnFoot(position, followDistance, turning) {
        const player = Player.getPlayer();
        if (!player.onGround()) return false;
        const dx = position.x - player.getX();
        const dz = position.z - player.getZ();
        const distance = Math.hypot(dx, dz);
        const stopDistance = turning ? followDistance / 2 : followDistance;
        if (distance <= stopDistance) return false;
        if (turning) {
            // One more tick of input plus the coast after releasing the keys can carry us past the limit.
            const friction = World.getWorld().getBlockState(player.getBlockPosBelowThatAffectsMyMovement()).getBlock().getFriction();
            const closing = (Player.getMotionX() * dx + Player.getMotionZ() * dz) / distance;
            const input = player.getSpeed() * (0.6 / friction) ** 3 * 0.98;
            if (distance - stopDistance < (closing + input) / (1 - 0.91 * friction)) return false;
        }
        const toward = (dir) => dir.x * dx + dir.z * dz;
        const [dir] = movementDirections().sort((a, b) => toward(b) - toward(a));
        // Once we can hit, only follow along a clear stride. Never jump or detour to close the last gap.
        if (stride(player, dir.x, dir.z, 1.2, 0.65, false, this.safeStep) !== WALK) return false;
        this.move(dir, distance > followDistance);
        return true;
    }

    approach(position, sneak, recovering, distanceToReach = 1.2) {
        const player = Player.getPlayer();
        if (!player.onGround()) {
            this.airborneSince ??= Date.now();
            // Aiming at the mob can rotate the takeoff keys away from the checked landing.
            const step = this.takeoff;
            if (step && player.tickCount === step.tick + 1) {
                step.tick = player.tickCount;
                step.turn = stepTurn(step.x, step.z, step.turn);
                setStepKeys(step.turn);
            } else Client.setKey('space', false);
            return Date.now() - this.airborneSince < 1500;
        }
        this.airborneSince = null;
        const dx = position.x - player.getX();
        const dz = position.z - player.getZ();
        const toward = (dir) => dir.x * dx + dir.z * dz;
        const minimum = recovering ? -0.01 : Math.max(0.01, Math.hypot(dx, dz) * 0.25);
        const drop = Math.min(MAX_DROP, Math.max(0, player.getY() - position.y));
        // A short final stride can put a mob within reach on this side of a low wall.
        const length = clamp(distanceToReach, 0.05, 1.2);
        let move = null;
        for (const dir of movementDirections().sort((a, b) => toward(b) - toward(a))) {
            const progress = toward(dir);
            if (progress < minimum || (move && progress < move.progress * 0.5)) break;
            // Compare the same forward progress so a diagonal cannot hide a wall just beyond its shorter reach.
            const probe = move ? (length * move.progress) / progress : length;
            const step = stride(player, dir.x, dir.z, probe, 0.65, !move, this.safeStep);
            if (step === BLOCKED && (drop <= 0.65 || !scanGround(dir, Math.max(1.2, probe), this.safeStep, drop))) continue;
            move = { dir, step, progress };
            if (step !== JUMP || recovering) break;
        }
        if (!move) {
            this.hold();
            return false;
        }
        const { dir, step } = move;
        // A standing jump can land short of a ledge at the far end of the stride.
        const jump = step === JUMP && (player.horizontalCollision || Player.getMotionX() * dir.x + Player.getMotionZ() * dir.z >= 0.08);
        if (sneak) setSneak(step === WALK && !this.shouldStepDown(player, dir));
        this.move(dir, !recovering && step === WALK, jump);
        return true;
    }

    shouldStepDown(player, dir) {
        const ahead = player
            .getBoundingBox()
            .move(dir.x * 0.5, 0, dir.z * 0.5)
            .setMaxY(player.getY() + 1.8);
        if (!World.getWorld().noBlockCollision(player, ahead.expandTowards(0, -player.maxUpStep(), 0))) return false;
        return scanGround(dir, 1.2, this.safeStep);
    }

    stepOffPane(position, canShoot = null) {
        const player = Player.getPlayer();
        const y = player.getY();
        const height = y - position.y;
        if (!player.onGround()) return false;
        const previous = this.paneExit;
        this.paneExit = null;
        if (height < 0.65) return false;
        // A toe can catch the pedestal for a tick before reaching the checked landing.
        const continuing = previous && player.tickCount < previous.until && y > previous.y && y <= previous.y + MAX_DROP;
        if (!continuing) {
            const block = World.getWorld().getBlockState(player.getOnPos()).getBlock();
            if (!Blocks.GLASS_PANE.equals(block) && !(block instanceof StainedGlassPaneBlock)) return false;
        }

        const dx = player.getX() - position.x;
        const dz = player.getZ() - position.z;
        const cost = (dir) => {
            if (continuing) return -(dir.x * previous.x + dir.z * previous.z);
            const gap = Math.hypot(dx + dir.x * 1.2, dz + dir.z * 1.2);
            return canShoot ? -gap : Math.abs(gap - 2);
        };
        const drop = continuing ? y - previous.y : Math.min(MAX_DROP, Math.ceil(height));
        let landing;
        const lower = (point, x, z) => {
            if (point.dy > -0.65) return false;
            landing = y + point.dy;
            return !canShoot || canShoot({ x: player.getX() + x, y: landing, z: player.getZ() + z });
        };
        const step = movementDirections()
            .sort((a, b) => cost(a) - cost(b))
            .find((dir) => scanGround(dir, 1.2, this.safeStep, drop, lower));
        if (!step) return false;
        this.paneExit = { x: step.x, z: step.z, y: landing, until: continuing ? previous.until : player.tickCount + 12 };
        this.move(step);
        return true;
    }

    keepDistance(target, distance, minimum, allowDrop = true) {
        if (distance >= minimum || !Player.getPlayer().onGround()) return this.hold();
        const dx = Player.getX() - target.x;
        const dz = Player.getZ() - target.z;
        const away = (dir) => dir.x * dx + dir.z * dz;
        const options = movementDirections()
            .filter((dir) => away(dir) >= -0.01)
            .sort((a, b) => away(b) - away(a));
        const step =
            options.find((dir) => scanGround(dir, 1.6, this.safeStep, 0.65)) || (allowDrop && options.find((dir) => scanGround(dir, 1.6, this.safeStep)));
        this.move(step);
    }
}

import { ArmorStandEntity, BatEntity, Blocks, SpiderEntity, TextDisplay } from '../../../utils/Constants';
import { getHeadTexture } from '../../../utils/HeadTexture';
import { angleToPlayer } from '../../../utils/Math';
import { slayerOwner } from '../../../utils/slayer/GenericSlayerBoss';
import { CombatBot } from '../CombatBot';
import { canShootEgg, exposedEggPoint } from './TarantulaGear';

const HEAD = net.minecraft.world.entity.EquipmentSlot.HEAD;
const EGG_TEXTURE = '4ceb0ed8fc2272b3d3d820676d52a38e7b2e8da8c687a233e0dabaa16c0e96df';
const EGG_LABEL = /(\d+)s\s+(\d+)\s*\/\s*(\d+)\b/i;
const EGG_GROUP_DISTANCE = 0.5;
const EGG_GRACE_MS = 250;
const EGG_LABEL_GRACE_MS = 2000;
const BROODFATHER = /\b(tarantula|primordial) broodfather(?:\s+([ivx]+)\b)?/i;
const CONJOINED = /\bconjoined brood\b|^dinnerbone$/i;
export const BROOD_LABEL_HEIGHT = 5;
const BROOD_LABEL_RADIUS = 1.5;
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const aboveNest = (point, base) => point.eyeY >= base.y && point.y <= base.y + 12 && Math.abs(point.x - base.x) <= 4.5 && Math.abs(point.z - base.z) <= 4.5;
const nearWeb = (base, web) =>
    Math.abs(web.x - Math.floor(base.x)) <= 3 && Math.abs(web.z - Math.floor(base.z)) <= 3 && Math.abs(web.y - Math.floor(base.y)) <= 1;

export function isBroodLabel(text, tier) {
    if (CONJOINED.test(text)) return tier === 'V';
    const match = text.match(BROODFATHER);
    if (!match || (match[1].toLowerCase() === 'primordial' && tier !== 'V')) return false;
    return !match[2] || match[2].toUpperCase() === tier;
}

// Both rows of a stacked spider's nameplate should pick the same column despite their different heights.
export function broodLabelDistanceSq(spider, point) {
    const height = point.y() - spider.getY();
    if (height > BROOD_LABEL_HEIGHT) return Infinity;
    const flatSq = (point.x() - spider.getX()) ** 2 + (point.z() - spider.getZ()) ** 2;
    const overhead = height >= 0 && flatSq <= BROOD_LABEL_RADIUS ** 2;
    if (!overhead && spider.getBoundingBox().distanceToSqr(point) > 2.4 ** 2) return Infinity;
    return flatSq + Math.min(0, height) ** 2;
}

function readEgg(columns, entity, point, text, maxHp, previous, now) {
    const label = text.match(EGG_LABEL);
    const timed = label && Number(label[3]) === maxHp && Number(label[2]) <= maxHp;
    const skull = entity instanceof ArmorStandEntity && getHeadTexture(entity.getItemBySlot(HEAD)) === EGG_TEXTURE;
    const unconfirmed = !skull && !timed;
    if (unconfirmed && (label || !previous || now - previous.confirmedAt >= EGG_LABEL_GRACE_MS || !entity.isAlive())) return;
    // The server can reuse a numeric ID while arrows for the old sac are still in flight.
    const uuid = String(entity.getUUID());
    const sameEgg = previous?.uuid === uuid;
    if (unconfirmed && (!sameEgg || previous.aim.distanceTo(entity.getEyePosition()) > 0.1)) return;
    // The timer can be on a separate display above several stacked skulls.
    const key = [point.x, point.z].join(',');
    const column = columns.get(key) || { point };
    if (timed) {
        column.hp = Number(label[2]);
        column.seconds = Number(label[1]);
    }
    if (!column.entity || column.unconfirmed || (skull && (!column.skull || point.y > column.entity.getY()))) {
        column.entity = entity;
        column.uuid = uuid;
        column.previous = sameEgg ? previous : null;
        column.skull = skull;
        column.unconfirmed = unconfirmed;
    }
    columns.set(key, column);
}

function updateShots(previous, hp, now) {
    if (!previous) return [];
    const shots = previous.shots.filter((shot) => now < shot.until);
    let dealt = previous.hp - hp;
    while (dealt > 0 && shots.length) dealt -= shots.shift().damage;
    return shots;
}

function eggShot(first, candidates, player) {
    const targets = [first];
    let sum = first.aim;
    for (const egg of candidates) {
        // A chain of close neighbors can put the outer sacs too far apart for one arrow.
        if (egg === first || targets.some((other) => other.aim.distanceTo(egg.aim) >= EGG_GROUP_DISTANCE)) continue;
        targets.push(egg);
        sum = sum.add(egg.aim);
    }
    if (targets.length > 1) {
        const aim = sum.scale(1 / targets.length);
        if (canShootEgg(player.getEyePosition(), aim, player)) return { targets, aim };
    }
    return { targets: [first], aim: first.exposed || first.aim };
}

export class TarantulaTracker {
    constructor(config) {
        this.tier = config.tierName;
        this.maxEggHp = config.eggHealth;
        this.actionDelay = config.actionDelay;
        this.clickDelay = config.clickDelay;
        this.bats = config.bats;
        this.conjoined = false;
        this.eggs = new Map();
        this.hatchTimes = new Map();
        this.endWave();
    }

    beginPreAim(now) {
        if (this.waitUntil) return;
        this.preAimAt = now + this.actionDelay();
        this.waitUntil = now + 6000;
    }

    endWave() {
        this.eggs.clear();
        this.focus = null;
        this.preAimAt = null;
        this.shootAt = null;
        this.aiming = false;
        this.waitUntil = 0;
        this.landing = null;
        this.web = null;
    }

    onChat(message) {
        if (this.maxEggHp && !this.conjoined && /^You need to kill the Broodfather['’]s hatchlings before it can be damaged again!$/i.test(message)) {
            this.beginPreAim(Date.now());
        }
    }

    blockUpdate(pos, state, schedule) {
        if (!this.maxEggHp || this.conjoined || !Blocks.COBWEB.equals(state.getBlock())) return;
        // Section updates reuse the packet's mutable BlockPos.
        const web = { x: pos.getX(), y: pos.getY(), z: pos.getZ(), at: Date.now() };
        schedule(() => {
            const player = CombatBot.getTargetPosition(Player.getPlayer());
            if ((this.anchor && nearWeb(this.anchor, web)) || (player && nearWeb(player, web))) this.web = web;
        });
    }

    update(boss, position, now) {
        this.bat = null;
        this.slamAim = null;
        const world = World.getWorld();
        const username = Player.getName().toLowerCase();
        const scanEggs = this.maxEggHp && !this.conjoined;
        if (!this.anchor || flat(this.anchor, position) > 0.75 || Math.abs(this.anchor.y - position.y) > 0.2) {
            // A failed spin can jump back to the player before the body and its labels agree on the landing.
            if (this.anchor && this.preAimAt != null && this.shootAt == null) this.landing = CombatBot.getTargetPosition(Player.getPlayer());
            this.anchor = position;
            this.stationaryAt = now;
        }
        const landing = this.landing && flat(this.landing, position) <= 12 && Math.abs(this.landing.y - position.y) <= 8 ? this.landing : null;
        let area = scanEggs ? boss.getBoundingBox().inflate(9, 4, 9).expandTowards(0, 9, 0) : boss.getBoundingBox().inflate(2, BROOD_LABEL_HEIGHT, 2);
        if (landing) area = area.expandTowards(landing.x - position.x, landing.y - position.y, landing.z - position.z);
        const foreign = [];
        const columns = new Map();
        let owned = false;
        let otherOwner = false;
        let closestLabel = Infinity;
        let labelId = null;
        let secondForm = false;
        let nearby;
        const matchesBoss = (label) => {
            if (!nearby) {
                nearby = [];
                for (const spider of world.getEntitiesOfClass(SpiderEntity, boss.getBoundingBox().inflate(5, 8, 5))) {
                    if (spider.isAlive()) nearby.push(spider);
                }
            }
            const match = CombatBot.resolveNametagTarget(label, nearby, BROOD_LABEL_HEIGHT, broodLabelDistanceSq);
            return match === boss || match?.getVehicle() === boss;
        };
        const read = (entity) => {
            const point = CombatBot.getTargetPosition(entity);
            if (!point) return;
            const nearBody = Math.abs(point.y - position.y) <= BROOD_LABEL_HEIGHT;
            const nearLanding = landing && Math.abs(point.y - landing.y) <= BROOD_LABEL_HEIGHT;
            // Under a low ceiling the sac can be above the boss even when its armor stand starts below it.
            if (scanEggs) point.eyeY = entity.getEyeY();
            const egg = scanEggs && (aboveNest(point, position) || (landing && aboveNest(point, landing)));
            if (!egg && !nearBody && !nearLanding) return;
            const text = CombatBot.getCleanEntityName(entity);
            if (egg) readEgg(columns, entity, point, text, this.maxEggHp, this.eggs.get(entity.getId()), now);
            if (!nearBody && !nearLanding) return;
            const offset = nearBody ? flat(point, position) : Infinity;
            const owner = slayerOwner(text);
            if (owner === username && offset <= BROOD_LABEL_RADIUS && matchesBoss(entity)) owned = true;
            if (owner && owner !== username) {
                if (offset < 0.9 && matchesBoss(entity)) otherOwner = true;
                foreign.push(point);
            } else if (BROODFATHER.test(text) || CONJOINED.test(text)) {
                if (!isBroodLabel(text, this.tier)) foreign.push(point);
                else if (offset > BROOD_LABEL_RADIUS || !matchesBoss(entity)) {
                    // Our own nameplate can still be at the previous landing for several ticks.
                    if (owner !== username && entity.getId() !== this.labelId) foreign.push(point);
                } else if (offset < closestLabel) {
                    labelId = entity.getId();
                    closestLabel = offset;
                    secondForm = CONJOINED.test(text);
                }
            }
        };
        for (const stand of world.getEntitiesOfClass(ArmorStandEntity, area)) read(stand);
        for (const display of world.getEntitiesOfClass(TextDisplay, area)) read(display);
        if (owned && labelId != null) this.labelId = labelId;
        this.ownerMismatch = otherOwner && !owned;
        if (this.ownerMismatch) {
            this.anchor = null;
            this.labelId = null;
            this.conjoined = false;
            return this.endWave();
        }
        if (this.tier === 'V' && (secondForm || CONJOINED.test(CombatBot.getCleanEntityName(boss)))) this.conjoined = true;
        if (this.conjoined || !this.maxEggHp) return this.endWave();

        if (this.web && now - this.stationaryAt >= 1750 && now - this.web.at <= 2500 && nearWeb(position, this.web)) this.beginPreAim(now);
        if (!columns.size && !this.waitUntil) return;
        const next = new Map();
        let nest = position;
        columns.forEach(({ point, entity, uuid, previous, hp, seconds, unconfirmed }) => {
            const base = aboveNest(point, position) ? position : landing;
            if (foreign.some((other) => flat(point, other) < flat(point, base) + 0.5)) return;
            const id = entity.getId();
            // The server countdown can stall or restart. Only a zero timer can age out a live sac.
            if (hp === 0) this.hatchTimes.set(uuid, now);
            else if (seconds > 0) this.hatchTimes.delete(uuid);
            else if (seconds === 0 && !this.hatchTimes.has(uuid)) this.hatchTimes.set(uuid, now + EGG_LABEL_GRACE_MS);
            if (now >= (this.hatchTimes.get(uuid) ?? Infinity)) return;
            if (base === landing) nest = landing;
            const health = hp ?? previous?.hp ?? this.maxEggHp;
            const shots = updateShots(previous, health, now);
            const confirmedAt = unconfirmed ? previous.confirmedAt : now;
            const pending = unconfirmed || shots.reduce((sum, shot) => sum + shot.damage, 0) >= health;
            next.set(id, { id, uuid, entity, aim: entity.getEyePosition(), hp: health, shots, pending, confirmedAt });
        });
        this.eggs = next;
        if (next.size) {
            if (this.shootAt == null) {
                // Early sacs replace the remaining pre-aim delay once, including when the warning was missed.
                this.shootAt = this.preAimAt == null || now < this.preAimAt ? now + this.clickDelay() : now;
                this.landing = nest;
            }
            this.waitUntil = now + EGG_GRACE_MS;
        } else {
            if (now >= this.waitUntil) return this.endWave();
            // Keep the current phase across a brief gap in marker updates, even if the delay expires.
            if (this.shootAt != null) return;
        }
        this.aiming = now >= (this.shootAt ?? this.preAimAt);
        if (this.aiming && !next.size && this.bats) this.trackBats(boss);
    }

    selectEggShot() {
        const player = Player.getPlayer();
        const eye = player.getEyePosition();
        const visible = [];
        for (const egg of this.eggs.values()) {
            if (canShootEgg(eye, egg.aim, player)) visible.push(egg);
        }
        // Keep grouping and midpoint calculations based on the actual centers.
        if (!visible.length) {
            for (const egg of this.eggs.values()) {
                egg.exposed = exposedEggPoint(eye, egg.aim, player);
                if (egg.exposed) visible.push(egg);
            }
        }
        const ready = visible.filter((egg) => !egg.pending);
        // Keep aiming while the server confirms the last arrows, without firing extras.
        const candidates = ready.length ? ready : visible;
        let best = null;
        let turn = Infinity;
        for (const egg of candidates) {
            const shot = eggShot(egg, candidates, player);
            if (shot.targets.length === candidates.length) {
                best = shot;
                break;
            }
            const angle = egg.uuid === this.focus ? -1 : angleToPlayer(shot.aim).distance;
            if (!best || shot.targets.length > best.targets.length || (shot.targets.length === best.targets.length && angle < turn)) {
                turn = angle;
                best = shot;
            }
        }
        this.focus = best ? best.targets[0].uuid : null;
        return best && { ...best, fire: ready.length > 0 };
    }

    trackBats(boss) {
        const player = Player.getPlayer();
        let sum = null;
        let count = 0;
        let turn = Infinity;
        for (const bat of World.getWorld().getEntitiesOfClass(BatEntity, boss.getBoundingBox().inflate(10))) {
            if (!bat.isAlive() || bat.isInvisible() || !player.hasLineOfSight(bat)) continue;
            const point = bat.getEyePosition();
            const angle = angleToPlayer(point).distance;
            if (angle < turn) {
                turn = angle;
                this.bat = bat;
            }
            const horizontal = Math.hypot(bat.getX() - player.getX(), bat.getZ() - player.getZ());
            if (Math.hypot(horizontal - 5, bat.getY() - player.getY()) < 8) {
                sum = sum ? sum.add(point) : point;
                count++;
            }
        }
        if (count) this.slamAim = sum.scale(1 / count);
    }
}

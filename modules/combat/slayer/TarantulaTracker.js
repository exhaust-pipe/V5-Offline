import { ArmorStandEntity, BatEntity, Blocks, TextDisplay } from '../../../utils/Constants';
import { getHeadTexture } from '../../../utils/HeadTexture';
import { angleToPlayer } from '../../../utils/Math';
import { slayerOwner } from '../../../utils/slayer/GenericSlayerBoss';
import { CombatBot } from '../CombatBot';

const HEAD = net.minecraft.world.entity.EquipmentSlot.HEAD;
const EGG_TEXTURE = '4ceb0ed8fc2272b3d3d820676d52a38e7b2e8da8c687a233e0dabaa16c0e96df';
const EGG_LABEL = /(\d+)s\s+(\d+)\s*\/\s*(\d+)\b/i;
const BROODFATHER = /\b(tarantula|primordial) broodfather(?:\s+([ivx]+)\b)?/i;
const CONJOINED = /\bconjoined brood\b|^dinnerbone$/i;
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export function isBroodLabel(text, tier) {
    if (CONJOINED.test(text)) return tier === 'V';
    const match = text.match(BROODFATHER);
    if (!match || (match[1].toLowerCase() === 'primordial' && tier !== 'V')) return false;
    return !match[2] || match[2].toUpperCase() === tier;
}

function readEgg(columns, entity, point, text, maxHp) {
    const label = text.match(EGG_LABEL);
    const timed = label && Number(label[3]) === maxHp && Number(label[2]) <= maxHp;
    const skull = entity instanceof ArmorStandEntity && getHeadTexture(entity.getItemBySlot(HEAD)) === EGG_TEXTURE;
    if (!skull && !timed) return;
    // The timer can be on a separate display above several stacked skulls.
    const key = [point.x, point.z].join(',');
    const column = columns.get(key) || { point };
    if (timed) {
        column.hp = Number(label[2]);
        column.seconds = Number(label[1]);
    }
    if (!column.entity || (skull && (!column.skull || point.y > column.entity.getY()))) {
        column.entity = entity;
        column.skull = skull;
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

export class TarantulaTracker {
    constructor(config) {
        this.tier = config.tierName;
        this.maxEggHp = config.eggHealth;
        this.bats = config.bats;
        this.conjoined = false;
        this.eggs = new Map();
        this.hatchTimes = new Map();
        this.endWave();
    }

    endWave() {
        this.eggs.clear();
        this.focus = null;
        this.waitUntil = 0;
        this.webAt = 0;
    }

    onChat(message) {
        if (this.maxEggHp && !this.conjoined && /^You need to kill the Broodfather['’]s hatchlings before it can be damaged again!$/i.test(message)) {
            this.waitUntil ||= Date.now() + 6000;
        }
    }

    blockUpdate(pos, state) {
        if (!this.maxEggHp || this.conjoined || !Blocks.COBWEB.equals(state.getBlock())) return;
        // Section updates reuse the packet's mutable BlockPos.
        const x = pos.getX();
        const y = pos.getY();
        const z = pos.getZ();
        const now = Date.now();
        Client.scheduleTask(() => {
            const p = this.anchor;
            if (p && Math.abs(x - Math.floor(p.x)) <= 3 && Math.abs(z - Math.floor(p.z)) <= 3 && Math.abs(y - Math.floor(p.y)) <= 1) this.webAt = now;
        });
    }

    update(boss, position, now) {
        this.bat = null;
        this.slamAim = null;
        const world = World.getWorld();
        const username = Player.getName().toLowerCase();
        const scanEggs = this.maxEggHp && !this.conjoined;
        const area = scanEggs ? boss.getBoundingBox().inflate(9, 4, 9).expandTowards(0, 9, 0) : boss.getBoundingBox().inflate(2, 5, 2);
        const foreign = [];
        const columns = new Map();
        let owned = false;
        let otherOwner = false;
        let closestLabel = Infinity;
        let secondForm = false;
        const read = (entity) => {
            const point = CombatBot.getTargetPosition(entity);
            if (!point) return;
            const offset = flat(point, position);
            const dy = point.y - position.y;
            if (Math.abs(dy) <= 5) {
                const text = CombatBot.getCleanEntityName(entity);
                const owner = slayerOwner(text);
                if (owner === username && offset < 1.5) owned = true;
                if (owner && owner !== username) {
                    if (offset < 0.9) otherOwner = true;
                    foreign.push(point);
                } else if (BROODFATHER.test(text) || CONJOINED.test(text)) {
                    if (offset > 1.5 || !isBroodLabel(text, this.tier)) foreign.push(point);
                    else if (offset < closestLabel) {
                        closestLabel = offset;
                        secondForm = CONJOINED.test(text);
                    }
                }
            } else if (scanEggs && dy >= 6 && dy <= 12 && offset <= 4.5) {
                readEgg(columns, entity, point, CombatBot.getCleanEntityName(entity), this.maxEggHp);
            }
        };
        for (const stand of world.getEntitiesOfClass(ArmorStandEntity, area)) read(stand);
        for (const display of world.getEntitiesOfClass(TextDisplay, area)) read(display);
        this.ownerMismatch = otherOwner && !owned;
        if (this.ownerMismatch) {
            this.anchor = null;
            this.conjoined = false;
            return this.endWave();
        }
        if (this.tier === 'V' && (secondForm || CONJOINED.test(CombatBot.getCleanEntityName(boss)))) this.conjoined = true;
        if (this.conjoined || !this.maxEggHp) return this.endWave();

        if (!this.anchor || flat(this.anchor, position) > 0.75 || Math.abs(this.anchor.y - position.y) > 0.2) {
            this.anchor = position;
            this.stationaryAt = now;
            this.webAt = 0;
        }
        if (now - this.stationaryAt >= 1750 && now - this.webAt <= 2500) this.waitUntil ||= now + 6000;
        if (!columns.size && !this.waitUntil) return;
        const next = new Map();
        columns.forEach(({ point, entity, hp, seconds }) => {
            if (foreign.some((other) => flat(point, other) < flat(point, position) + 0.5)) return;
            const id = entity.getId();
            // A stale timer display can linger after the hatch. Leave room for server lag.
            let hatches = this.hatchTimes.get(id) ?? Infinity;
            if (seconds != null) {
                hatches = hp === 0 ? now : Math.min(hatches, now + (seconds + 2) * 1000);
                this.hatchTimes.set(id, hatches);
            }
            if (now >= hatches) return;
            const previous = this.eggs.get(id);
            const health = hp ?? previous?.hp ?? this.maxEggHp;
            const shots = updateShots(previous, health, now);
            const pending = shots.reduce((sum, shot) => sum + shot.damage, 0) >= health;
            next.set(id, { id, entity, hp: health, shots, pending });
        });
        this.eggs = next;
        if (next.size) this.waitUntil = now + 250;
        else if (this.waitUntil && now >= this.waitUntil) this.endWave();
        else if (this.bats && this.waitUntil > now + 250) this.trackBats(boss);
    }

    selectEgg() {
        let best = null;
        let turn = Infinity;
        let pending = null;
        for (const egg of this.eggs.values()) {
            if (!Player.getPlayer().hasLineOfSight(egg.entity)) continue;
            if (egg.pending) {
                if (!pending || egg.id === this.focus) pending = egg;
                continue;
            }
            if (egg.id === this.focus) return egg;
            const angle = angleToPlayer(egg.entity.getEyePosition()).distance;
            if (angle < turn) {
                turn = angle;
                best = egg;
            }
        }
        // Keep aiming at the last sac until server-side damage arrives.
        best ||= pending;
        this.focus = best?.id;
        return best;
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

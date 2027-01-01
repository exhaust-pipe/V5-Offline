import { ArmorStandEntity, Blocks, BP, EndermanEntity, TextDisplay } from '../../../utils/Constants';
import { getHeadTexture } from '../../../utils/HeadTexture';
import { angleToPlayer } from '../../../utils/Math';
import { Raytrace } from '../../../utils/Raytrace';
import { distance2D, distance3D } from '../../../utils/Utils';
import { readSlayerHealth, slayerOwner } from '../../../utils/slayer/GenericSlayerBoss';
import { CombatBot } from '../CombatBot';

const BEACONS = [new BlockType('minecraft:beacon')];
const HEAD_SLOT = net.minecraft.world.entity.EquipmentSlot.HEAD;
const BEACON_ITEM = net.minecraft.world.item.Items.BEACON;
const PLACEMENT_MAX_AGE_MS = 1000;
const FLIGHT_RECOVERY_MS = 1300;
const NUKEKUBI = 'eb07594e2df273921a77c101d0bfdfa1115abed5b9b2029eb496ceba9bdbb4b3';
const HITS = /\b([1-9]\d{0,2})\s*hits?\b/i;
const SERAPH = /\bvoidgloom seraph\b/i;
const SERAPH_TIER = /\bvoidgloom seraph\s+([ivx]+)\b/i;
const SHIELD_LABEL = /^[^\w]*[1-9]\d{0,2}\s*hits?[^\w]*$/i;
const flat = (a, b) => distance2D(a.x, a.z, b.x, b.z);
const distance = (a, b) => distance3D(a.x, a.y, a.z, b.x, b.y, b.z);
const key = (point) => [point.x, point.y, point.z].join(',');
const isBeacon = (state) => !!state && Blocks.BEACON.equals(state.getBlock());
const beaconAt = (point) => isBeacon(World.getWorld().getBlockState(new BP(point.x, point.y, point.z)));

function differentTier(text, tierName) {
    const match = text.match(SERAPH_TIER);
    return match && match[1].toUpperCase() !== tierName;
}

export function isSeraphLabel(text, tierName) {
    return (SERAPH.test(text) && !differentTier(text, tierName)) || SHIELD_LABEL.test(text);
}

// A buried Seraph's nametag can be closer to a neighbouring Enderman's torso than to its own hitbox.
export function seraphLabelDistanceSq(boss, point) {
    return point.distanceToSqr(boss.getX(), boss.getBoundingBox().maxY, boss.getZ());
}

export class VoidgloomTracker {
    constructor(tierName, summons) {
        this.tierName = tierName;
        this.summons = summons;
        this.hp = null;
        this.hits = 0;
        this.lastShieldHits = 0;
        this.shieldRound = 0;
        this.shieldBroken = false;
        this.lastHitAt = 0;
        this.heads = new Map();
        this.focus = null;
        this.placements = new Map();
        this.nextScanAt = 0;
        this.carrying = false;
        this.releaseUntil = 0;
        this.flight = null;
        this.glyph = null;
        this.foreign = [];
    }

    readLabels(boss, position, stands, displays, now) {
        const player = Player.getName().toLowerCase();
        this.foreign = [];
        let ownLabel = false;
        let otherOwner = false;
        let nearby;
        const matchesBoss = (label, range) => {
            if (label === boss) return true;
            if (!nearby) {
                const area = boss.getBoundingBox().inflate(4, 6, 4);
                nearby = [boss];
                for (const entity of World.getWorld().getEntitiesOfClass(EndermanEntity, area)) {
                    if (entity !== boss && entity.isAlive()) nearby.push(entity);
                }
            }
            if (nearby.length === 1) return true;
            const target = CombatBot.resolveNametagTarget(label, nearby, range, seraphLabelDistanceSq);
            return !target || target === boss;
        };
        let hits = 0;
        let standalone = 0;
        let hp = null;
        let standaloneHp = null;
        let souls = 0;
        const readLabel = (label, text) => {
            if (!text) return;
            const point = CombatBot.getTargetPosition(label);
            if (!point) return;
            const offset = flat(point, position);
            const seraph = SERAPH.test(text);
            const owner = slayerOwner(text);
            if (
                this.summons &&
                !owner &&
                label !== boss &&
                text
                    .toLowerCase()
                    .replace('’', "'")
                    .startsWith(player + "'s ") &&
                !/\b(?:power orb|flare|pet)\b/i.test(text)
            ) {
                souls++;
                return;
            }
            if (owner === player && offset <= 1.8 && matchesBoss(label, 2.4)) ownLabel = true;
            if ((seraph && (offset > 1.5 || differentTier(text, this.tierName) || !matchesBoss(label, 1.8))) || (owner && owner !== player)) {
                if (owner && owner !== player && offset < 0.85 && Math.abs(point.y - position.y) <= 5.5 && matchesBoss(label, 2.4)) otherOwner = true;
                this.foreign.push(point);
                return;
            }
            if (offset > 1.5 || Math.abs(point.y - position.y) > 5.5) return;
            const match = text.match(HITS);
            if (seraph) {
                if (match) hits = Number(match[1]);
                else hp = readSlayerHealth(text) ?? hp;
            } else if (offset < 0.9) {
                if (match && SHIELD_LABEL.test(text)) standalone = Number(match[1]);
                else if (/^\s*[\d,.]+[km]?\s*(?:[❤\uE000]|\/)/i.test(text)) standaloneHp = readSlayerHealth(text) ?? standaloneHp;
            }
        };

        readLabel(boss, CombatBot.getCleanEntityName(boss));
        for (const stand of stands) {
            const name = stand.getCustomName();
            if (name) readLabel(stand, ChatLib.removeFormatting(String(name.getString())));
        }
        for (const display of displays) readLabel(display, CombatBot.getCleanEntityName(display));
        this.ownerMismatch = otherOwner && !ownLabel;
        if (this.ownerMismatch) return;
        if (!this.foreign.some((other) => flat(other, position) < 2)) {
            hits ||= standalone;
            hp ??= standaloneHp;
        }
        if (hits) {
            // A GUI, a portal trip or missing labels can hide part of the same shield.
            if (!this.shieldRound || this.shieldBroken || hits > this.lastShieldHits + 10) {
                if (this.shieldRound) this.summons?.newShield();
                this.shieldRound++;
            }
            this.shieldBroken = false;
            this.lastShieldHits = hits;
            this.hits = hits;
            this.lastHitAt = now;
        } else if (hp !== null && (this.hits <= 12 || (this.hp !== null && hp < this.hp) || now - this.lastHitAt >= 100)) {
            if (this.hp !== null && hp < this.hp) this.shieldBroken = true;
            this.hits = 0;
        } else if (now - this.lastHitAt > 1000) this.hits = 0;
        if (hp !== null) this.hp = hp;
        this.summons?.observe(souls, now);
    }

    update(boss, position, now) {
        const world = World.getWorld();
        const area = boss.getBoundingBox().inflate(22, 8, 22);
        const stands = world.getEntitiesOfClass(ArmorStandEntity, area);
        this.readLabels(boss, position, stands, world.getEntitiesOfClass(TextDisplay, area), now);
        if (this.ownerMismatch) return;
        const carrying = isBeacon(boss.getCarriedBlock());
        if (this.carrying && !carrying) this.releaseUntil = now + 2000;
        this.carrying = carrying;
        const visibleHeads = new Set();
        for (const stand of stands) {
            const helmet = stand.getItemBySlot(HEAD_SLOT);
            if (helmet.isEmpty()) continue;
            const point = CombatBot.getTargetPosition(stand);
            if (!point) continue;
            const id = String(stand.getUUID());
            if (BEACON_ITEM.equals(helmet.getItem())) {
                if (
                    (this.flight && this.flight.id === id) ||
                    (!this.flight && (flat(point, position) < 5 || now < this.releaseUntil) && this.belongsToBoss(point, position))
                ) {
                    this.flight = { id, point, lastSeen: now };
                }
            } else if (distance(point, position) < 12 && (stand.isInvisible() || stand.isMarker()) && getHeadTexture(helmet) === NUKEKUBI) {
                point.y += stand.isSmall() ? 0.85 : 1.7;
                if (!this.belongsToBoss(point, position)) continue;
                visibleHeads.add(id);
                const head = this.heads.get(id);
                if (!head || distance(head.point, point) > 0.16) {
                    this.heads.set(id, { id, point, firstSeen: head?.firstSeen ?? now, settledAt: now + 250, retryAt: head?.retryAt ?? 0 });
                }
            }
        }
        for (const id of this.heads.keys()) if (!visibleHeads.has(id)) this.heads.delete(id);
        this.updateGlyph(position, now);
    }

    belongsToBoss(point, boss) {
        const ownDistance = flat(point, boss);
        return !this.foreign.some((other) => flat(point, other) < ownDistance + 1);
    }

    blockUpdate(pos, state, schedule) {
        if (!isBeacon(state)) return;
        // Section updates reuse a mutable position on the network thread.
        const point = { x: pos.getX(), y: pos.getY(), z: pos.getZ(), placedAt: Date.now() };
        schedule(() => {
            const id = key(point);
            if (this.glyph && key(this.glyph) === id) return;
            const previous = this.placements.get(id);
            if (!previous || point.placedAt - previous.placedAt > PLACEMENT_MAX_AGE_MS) this.placements.set(id, point);
        });
    }

    activeGlyph(now) {
        if (this.glyph && (now >= this.glyph.deadline || !beaconAt(this.glyph))) {
            this.glyph = null;
            this.releaseUntil = 0;
            this.flight = null;
        }
        return this.glyph;
    }

    updateGlyph(boss, now) {
        if (this.flight && now - this.flight.lastSeen > FLIGHT_RECOVERY_MS) this.flight = null;
        if (this.activeGlyph(now)) return;

        let best = null;
        let bestDistance = Infinity;
        const flight = this.flight;
        const consider = (point) => {
            if (flat(boss, point) > 22 || Math.abs(boss.y - point.y) > 8) return;
            const gap = distance(flight ? flight.point : boss, point);
            if (gap >= bestDistance || !beaconAt(point)) return;
            if ((!flight || gap >= 5) && (!this.belongsToBoss(point, boss) || (this.foreign.length && now >= this.releaseUntil))) return;
            if (flight && gap >= 5 && now <= flight.lastSeen) return;
            best = point;
            bestDistance = gap;
        };
        for (const [id, point] of this.placements) {
            if (now - point.placedAt > PLACEMENT_MAX_AGE_MS) this.placements.delete(id);
            else consider(point);
        }
        // A foreign packet must not suppress the fallback or shorten the flight's recovery window.
        if (flight && bestDistance >= 5 && now >= this.nextScanAt && now > flight.lastSeen) {
            this.nextScanAt = now + 200;
            const { x, y, z } = flight.point;
            for (const block of World.getBlocksInBox(x - 3, y - 4, z - 3, x + 3, y + 3, z + 3, BEACONS)) {
                consider({ x: block.x, y: block.y, z: block.z, placedAt: flight.lastSeen });
            }
        }
        if (best) {
            this.placements.clear();
            this.glyph = { ...best, deadline: best.placedAt + 5000 };
        }
    }

    gazeTarget(now, health, mounted, radiation, adaptive) {
        if (this.focus && this.heads.get(this.focus.id) !== this.focus) this.focus = null;
        if (health > 0.5 && !radiation) {
            const deferSingle = adaptive && this.heads.size === 1 && now - this.heads.values().next().value.firstSeen < 5000;
            if (mounted || (deferSingle && !this.focus)) {
                this.focus = null;
                return null;
            }
        }
        const eye = Player.getPlayer().getEyePosition();
        const visible = (head) => Raytrace.isLineClear(eye.x(), eye.y(), eye.z(), head.point.x, head.point.y, head.point.z);
        if (this.focus && visible(this.focus)) {
            const head = this.focus;
            if (angleToPlayer(head.point).distance <= 8) {
                head.lookingSince ??= now;
                if (now - head.lookingSince >= 700) head.retryAt = now + 1000;
            } else head.lookingSince = null;
            if (now >= head.retryAt && now - head.startedAt < 2000) return head.point;
            head.retryAt = now + 1000;
        }
        this.focus = null;
        let smallestTurn = Infinity;
        for (const head of this.heads.values()) {
            if (now < head.settledAt || now < head.retryAt || !visible(head)) continue;
            const turn = angleToPlayer(head.point).distance;
            if (turn < smallestTurn) {
                smallestTurn = turn;
                this.focus = head;
            }
        }
        if (!this.focus) return null;
        this.focus.lookingSince = null;
        this.focus.startedAt = now;
        return this.focus.point;
    }
}

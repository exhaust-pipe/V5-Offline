import { ArmorStandEntity, DataComponents, IS_MC_26_3, MCHand } from '../Constants';
import { getHeadTexture } from '../HeadTexture';
import {
    ClientboundOpenScreenPacket,
    ClientboundSetActionBarTextPacket,
    ClientboundSystemChatPacket,
    ServerboundUseItemOnPacket,
    ServerboundUseItemPacket,
} from '../Packets';
import { toolId } from '../player/Inventory';

const HEAD = net.minecraft.world.entity.EquipmentSlot.HEAD;
const PROFILES = {
    RADIANT_POWER_ORB: { radius: 18, label: /\bRadiant\b/i },
    MANA_FLUX_POWER_ORB: { radius: 18, label: /\bMana\s*Flux\b/i },
    OVERFLUX_POWER_ORB: { radius: 18, label: /\bOver\s*Flux\b/i },
    PLASMAFLUX_POWER_ORB: { radius: 20, label: /\bPlasma\s*Flux\b/i },
    WARNING_FLARE: { radius: 40, cooldown: 20 },
    ALERT_FLARE: { radius: 40, cooldown: 20 },
    SOS_FLARE: { radius: 40, cooldown: 10 },
};
const MATCH_TICKS = 40;
const RESPONSE_MS = 2000;
const EXIT_GRACE_MS = 2000;
const RESOURCE_FAILURE = /^[^\w:]*(?:not enough|insufficient|you (?:don't|do not) have enough) (?:mana|vitality)\b/i;
const PLACEMENT_FAILURE = /^[^\w:]*you (?:can't|cannot) (?:use|place|deploy|shoot) (?:[\w ]+ )?(?:power orb|flare|deployable)\b/i;

function deployableId(item) {
    if (!item) return null;
    let id = toolId(item);
    if (id.startsWith('minecraft:')) {
        const name = ChatLib.removeFormatting(item.getName()).match(/\b(?:(?:Radiant|Mana Flux|Overflux|Plasmaflux) Power Orb|(?:Warning|Alert|SOS) Flare)\b/i);
        id = name && name[0].toUpperCase().replace(/ /g, '_');
    }
    return Object.prototype.hasOwnProperty.call(PROFILES, id) ? id : null;
}

export function findDeployableSlot() {
    const inventory = Player.getInventory();
    let flare = -1;
    for (let slot = 0; inventory && slot < 9; slot++) {
        const id = deployableId(inventory.getStackInSlot(slot));
        if (!id) continue;
        if (PROFILES[id].label) return slot;
        if (flare < 0) flare = slot;
    }
    return flare;
}

function milliseconds(match, fallbackSeconds) {
    return 1000 * ((match && Number(match[1]) * (/^m/i.test(match[2]) ? 60 : 1)) || fallbackSeconds);
}

class DeployableArea {
    constructor(item, id, now) {
        const profile = PROFILES[id];
        const lore = ChatLib.removeFormatting((item.getLore() || []).join(' ')).replace(/\s+/g, ' ');
        this.id = id;
        this.orb = !!profile.label;
        this.radius = Number(lore.match(/\bwithin (\d+) blocks?\b/i)?.[1]) || profile.radius;
        this.margin = Math.min(this.orb ? 6 : 10, this.radius / 3);
        this.placedAt = now;
        this.expiresAt = now + milliseconds(lore.match(/\bfor (\d+(?:\.\d+)?) *(m(?:inutes?)?|s(?:econds?)?)\b/i), this.orb ? 60 : 180);
        this.readyAt = now + milliseconds(lore.match(/\bCooldown: *(\d+(?:\.\d+)?) *(m|s)\b/i), profile.cooldown || 0);
        this.center = Player.getPlayer().position();
        this.confirmed = false;
        this.outsideSince = null;
        if (this.orb) {
            this.texture = getHeadTexture(item.toMC());
            this.bounds = Player.getPlayer().getBoundingBox().inflate(8);
            this.existing = new Set();
            for (const stand of this.stands()) this.existing.add(stand.getId());
            this.searchUntil = Player.getPlayer().tickCount + MATCH_TICKS;
        }
    }

    stands() {
        return World.getWorld().getEntitiesOfClass(ArmorStandEntity, this.bounds);
    }

    matches(stand) {
        const helmet = stand.getItemBySlot(HEAD);
        const id = helmet.get(DataComponents.CUSTOM_DATA)?.copyTag()?.getStringOr('id', '');
        if (id) return String(id) === this.id;
        if (this.texture && this.texture === getHeadTexture(helmet)) return true;
        const name = ChatLib.removeFormatting(String(stand.getCustomName()?.getString() || ''));
        return PROFILES[this.id].label.test(name) && /\bPower Orb\b|\d+\s*s\b/i.test(name);
    }

    locate() {
        if (!this.existing) return;
        if (Player.getPlayer().tickCount > this.searchUntil) {
            this.existing = null;
            return;
        }
        let closest = null;
        let distance = 8;
        for (const stand of this.stands()) {
            if (this.existing.has(stand.getId())) continue;
            const gap = stand.position().distanceTo(this.center);
            if (gap > distance || !this.matches(stand)) continue;
            closest = stand;
            distance = gap;
        }
        if (closest) {
            this.center = closest.position();
            this.confirmed = true;
            this.existing = null;
        }
    }

    distance() {
        return Player.getPlayer().position().distanceTo(this.center);
    }

    coversPlayer() {
        return this.distance() <= this.radius;
    }

    penalty(x, y, z) {
        const outside = Math.hypot(x - this.center.x(), y - this.center.y(), z - this.center.z()) - this.radius;
        if (outside <= -this.margin) return 0;
        // Even a short sneaking step should help at the edge, without pulling us away from a distant boss.
        return Math.min(1.3, 0.4 * (1 + outside / this.margin) + 0.3 * Math.max(0, outside + 2));
    }
}

let area = null;
let pending = null;
let retryAt = 0;

export function currentDeployable(now) {
    return area && now < area.expiresAt ? area : null;
}

export function deployableReady(now) {
    if (now < retryAt) return false;
    const active = currentDeployable(now);
    if (!active) return true;
    return active.outsideSince !== null && now - active.outsideSince >= EXIT_GRACE_MS && now >= active.readyAt && !active.coversPlayer();
}

export function deployableStatus() {
    const now = Date.now();
    const active = currentDeployable(now);
    if (!active || !Player.getPlayer()) return '-';
    const distance = active.distance();
    const name = active.orb ? 'Orb' : 'Flare';
    const remaining = Math.ceil((active.expiresAt - now) / 1000);
    return `${name} ${active.confirmed ? '' : '~'}${distance.toFixed(1)}/${active.radius}m ${remaining}s`;
}

function onUse(packet, event) {
    if (event.isCancelled() || (IS_MC_26_3 ? packet.hand() : packet.getHand()) !== MCHand.MAIN_HAND) return;
    const item = Player.getHeldItem();
    const id = deployableId(item);
    if (!id) {
        if (pending) pending.usedAnotherItem = true;
        return;
    }
    const now = Date.now();
    // A single right click on a block can send both use packets.
    if (area && area.id === id && (now < area.readyAt || now - area.placedAt < 250)) return;
    pending = { previous: currentDeployable(now), until: now + RESPONSE_MS, onBlock: packet instanceof ServerboundUseItemOnPacket };
    area = new DeployableArea(item, id, now);
}

export function watchDeployables(owner, enabled) {
    owner
        .on('packetSent', (packet, event) => {
            if (enabled()) onUse(packet, event);
        })
        .setFilteredClasses([ServerboundUseItemPacket, ServerboundUseItemOnPacket]);
    owner
        .on('packetReceived', (packet) => {
            const attempt = pending;
            if (!attempt || Date.now() > attempt.until || !enabled()) return;
            if (packet instanceof ClientboundOpenScreenPacket) {
                if (attempt.onBlock && !attempt.usedAnotherItem) attempt.rejected = true;
                return;
            }
            const text = packet instanceof ClientboundSystemChatPacket ? packet.content() : packet.text();
            const message = ChatLib.removeFormatting(String(text.getString()));
            if (PLACEMENT_FAILURE.test(message) || (!attempt.usedAnotherItem && RESOURCE_FAILURE.test(message))) attempt.rejected = true;
        })
        .setFilteredClasses([ClientboundSystemChatPacket, ClientboundSetActionBarTextPacket, ClientboundOpenScreenPacket]);
    owner.on('tick', () => {
        if (!area || !enabled() || !Player.getPlayer()) return;
        const now = Date.now();
        if (pending && pending.rejected) {
            area = pending.previous;
            pending = null;
            retryAt = now + RESPONSE_MS;
            return;
        }
        if (now >= area.expiresAt) {
            area = null;
            pending = null;
            return;
        }
        area.locate();
        if (pending && (area.confirmed || now > pending.until)) pending = null;
        if (area.coversPlayer()) area.outsideSince = null;
        else area.outsideSince ??= now;
    });
}

register('worldUnload', () => {
    area = null;
    pending = null;
    retryAt = 0;
});

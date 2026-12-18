import { ArmorStandEntity, Blocks, TextDisplay } from '../../../utils/Constants';
import { slayerOwner } from '../../../utils/slayer/GenericSlayerBoss';
import { CombatBot } from '../CombatBot';

const BEDROCK = 'minecraft:bedrock';
const RED = 'minecraft:red_terracotta';
const SURFACES = [
    RED,
    'minecraft:white_terracotta',
    'minecraft:orange_terracotta',
    'minecraft:light_gray_terracotta',
    'minecraft:acacia_planks',
    'minecraft:acacia_slab',
    'minecraft:acacia_stairs',
    'minecraft:quartz_block',
    'minecraft:quartz_slab',
    'minecraft:quartz_stairs',
    'minecraft:smooth_quartz_slab',
];
const MARKERS = new Set([...SURFACES, BEDROCK]);
export const DANGEROUS_BLOCKS = SURFACES.map((name) => new BlockType(name));
const TYPES = [...DANGEROUS_BLOCKS, new BlockType(BEDROCK)];
const HEAD = net.minecraft.world.entity.EquipmentSlot.HEAD;
const TNT = net.minecraft.world.item.Items.TNT;
const BOOM = /\bboom!(?=\s|$)|^\s*boom(?:\s+\d{1,2}:\d\d)?\s*$/i;
export const RECOVERY_MS = 2000;
const CHARGE_MS = 5000;
const SCAN_MS = 150;
const SCAN_RADIUS = 8;
const cell = (value) => Math.floor(value / 4);
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const inScan = (p, origin) => Math.abs(p.x - origin.x) <= SCAN_RADIUS && Math.abs(p.z - origin.z) <= SCAN_RADIUS && p.y >= origin.y - 4 && p.y <= origin.y + 2;
const floor = (p) => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });

export class AtonedHorrorTracker {
    constructor() {
        this.blocks = new Map();
        this.regions = [];
        this.nextScan = 0;
        this.hazards = new Map();
        this.center = null;
        this.deadline = 0;
        this.ownerMismatch = false;
        this.lastBoss = null;
        this.stillTicks = 0;
    }

    blockUpdate(pos, state) {
        // Section packets reuse a mutable position on the network thread. Each fight owns its tracker.
        const point = { x: pos.getX(), y: pos.getY(), z: pos.getZ() };
        if (this.regions.length && !this.regions.some((region) => inScan(point, region))) return;
        Client.scheduleTask(() => this.observe(point, String(new BlockType(state.getBlock()).getRegistryName()), Date.now(), true));
    }

    observe(point, name, now, packet) {
        const key = [point.x, point.y, point.z].join(',');
        const old = this.blocks.get(key);
        if (!MARKERS.has(name)) {
            if (old) this.clearMark(key, old, now);
            return;
        }
        if (old && old.name === name && !old.until) {
            old.seen = now;
            if (packet) old.changedAt = now;
            return;
        }
        const changed = packet || !!old || this.regions.some((region) => inScan(point, region));
        this.blocks.set(key, { ...point, name, first: now, seen: now, changedAt: changed ? now : 0, until: 0 });
    }

    clearMark(key, mark, now) {
        if (mark.name === BEDROCK) this.blocks.delete(key);
        else if (!mark.until) mark.until = now + RECOVERY_MS;
    }

    scan(player, boss, now) {
        const regions = [floor(player)];
        if (boss && (flat(player, boss) > 3 || Math.abs(player.y - boss.y) > 1)) regions.push(floor(boss));
        for (const { x, y, z } of regions) {
            const blocks = World.getBlocksInBox(x - SCAN_RADIUS, y - 4, z - SCAN_RADIUS, x + SCAN_RADIUS, y + 2, z + SCAN_RADIUS, TYPES);
            for (const block of blocks) {
                this.observe({ x: block.x, y: block.y, z: block.z }, String(block.type.getRegistryName()), now, false);
            }
        }
        for (const [key, mark] of this.blocks) {
            if (mark.seen >= now || mark.until) continue;
            if (regions.some((region) => inScan(mark, region))) this.clearMark(key, mark, now);
            else this.blocks.delete(key);
        }
        this.regions = regions;
        this.nextScan = now + SCAN_MS;
    }

    readEntities(target, position) {
        const player = Player.getPlayer();
        const area = player.getBoundingBox().inflate(20, 10, 20);
        const username = Player.getName().toLowerCase();
        const alerts = [];
        const foreign = [];
        let ownLabel = false;
        const read = (entity, text) => {
            if (!position || !text) return;
            const point = CombatBot.getTargetPosition(entity);
            if (!point || Math.abs(point.y - position.y) > 5.5) return;
            const gap = flat(point, position);
            const owner = slayerOwner(text);
            if (owner === username && gap <= 1.8) ownLabel = true;
            if ((owner && owner !== username) || (gap > 1.5 && /\batoned horror\b/i.test(text))) foreign.push(point);
            if (gap <= 1.5 && BOOM.test(text)) alerts.push(point);
        };
        if (target) read(target, CombatBot.getCleanEntityName(target));
        for (const entity of World.getWorld().getEntities(player, area)) {
            if (entity instanceof TextDisplay) {
                read(entity, CombatBot.getCleanEntityName(entity));
                continue;
            }
            if (entity instanceof ArmorStandEntity) {
                const name = entity.getCustomName();
                if (name) read(entity, ChatLib.removeFormatting(String(name.getString())));
                if (!TNT.equals(entity.getItemBySlot(HEAD).getItem())) continue;
            } else {
                const type = String(entity.getType().getDescriptionId());
                if (type !== 'entity.minecraft.tnt' && !(type === 'entity.minecraft.falling_block' && Blocks.TNT.equals(entity.getBlockState().getBlock())))
                    continue;
            }
            const point = CombatBot.getTargetPosition(entity);
            if (point) this.addHazard({ ...point, airborne: true });
        }
        this.ownerMismatch = !!position && !ownLabel && foreign.some((other) => flat(other, position) < 0.9);
        this.foreign = foreign;
        return alerts.some((alert) => this.belongsToBoss(alert, position));
    }

    belongsToBoss(point, position) {
        const distance = flat(point, position);
        return !this.foreign.some((other) => flat(point, other) < distance + 0.3);
    }

    update(target, position, player, now) {
        this.radius = Player.getPlayer().getBbWidth() / 2;
        this.hazards.clear();
        const boom = this.readEntities(target, position);
        if (this.ownerMismatch) position = null;
        if (now >= this.nextScan) this.scan(player, position || this.center, now);
        let bedrock = 0;
        const origin = this.center || position;
        for (const [key, mark] of this.blocks) {
            if (mark.until && now >= mark.until) {
                this.blocks.delete(key);
                continue;
            }
            const point = { x: mark.x + 0.5, y: mark.y + 1, z: mark.z + 0.5 };
            // A warning may already be visible in the first snapshot. Only discount unchanging scenery after a full charge.
            if (!mark.until && (!mark.changedAt || mark.name === BEDROCK) && now - (mark.changedAt || mark.first) > CHARGE_MS + RECOVERY_MS) continue;
            if (mark.name === BEDROCK) {
                if (origin && mark.changedAt && Math.abs(point.y - origin.y) <= 2.5 && flat(point, origin) <= 7.5 && this.belongsToBoss(point, origin))
                    bedrock++;
                continue;
            }
            this.addHazard({ ...point, cooling: !!mark.until, red: mark.name === RED });
        }

        this.stillTicks = position && this.lastBoss && flat(position, this.lastBoss) <= 0.03 ? this.stillTicks + 1 : 0;
        this.lastBoss = position;
        if (position && (boom || (bedrock >= 4 && this.stillTicks >= 4))) {
            if (!this.center) {
                this.center = { ...position };
                this.deadline = now + CHARGE_MS;
            }
            this.lastSignal = now;
        }
        if (!this.center || bedrock || now - this.lastSignal < 400) return;
        if ((position && !this.stillTicks && flat(position, this.center) > 0.6) || now >= this.deadline + 1250) {
            this.center = null;
            this.deadline = 0;
        }
    }

    addHazard(h) {
        h.radius = (h.red ? 3.4 : h.airborne ? 2.8 : 1.5) + this.radius;
        for (let x = cell(h.x - h.radius); x <= cell(h.x + h.radius); x++) {
            for (let z = cell(h.z - h.radius); z <= cell(h.z + h.radius); z++) {
                const key = x + ',' + z;
                if (!this.hazards.has(key)) this.hazards.set(key, []);
                this.hazards.get(key).push(h);
            }
        }
    }

    risk(point) {
        const nearby = this.hazards.get(cell(point.x) + ',' + cell(point.z));
        if (!nearby) return 0;
        let level = 0;
        let pressure = 0;
        for (const h of nearby) {
            const dx = Math.abs(point.x - h.x);
            const dz = Math.abs(point.z - h.z);
            if (dx >= h.radius || dz >= h.radius || Math.abs(point.y - h.y) > (h.airborne ? 5 : 2.5)) continue;
            const distance = h.red || h.airborne ? Math.hypot(dx, dz) : Math.max(dx, dz);
            if (distance >= h.radius) continue;
            const severity = h.cooling ? 1 : h.red && distance <= 1.9 + this.radius ? 3 : 2;
            level = Math.max(level, severity);
            pressure += (1 - distance / h.radius) * severity;
        }
        // Keep overlapping warnings below the next severity tier while retaining a gradient inside a large blast.
        return level + pressure / (1 + pressure);
    }
}

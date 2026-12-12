import { ArmorStandEntity, Color, DataComponents, Vec3d, WolfEntity, WolfVariants } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { isSkyblock, mc } from '../../utils/Utils';

const SUMMON_VARIANTS = new Map([
    ['Warrior Wolf', WolfVariants.STRIPED],
    ['Ranger Wolf', WolfVariants.RUSTY],
    ['Howling Wolf', WolfVariants.SPOTTED],
    ['Explosive Wolf', WolfVariants.BLACK],
]);
const BOSS_NAME = 'Packmaster Soul';
const OWNER_LINE = /^.+?'s SLAYER BOSS$/;
const DISCOVERY_REACH = 32;
const SUMMON_REACH = 16;
const BIND_REACH = 2;
const BOSS_TIMEOUT_MS = 10000;
const RIDING_ENTER = 0.6;
const RIDING_EXIT = 0.35;
const RIDING_GRACE_MS = 1500;
const BOB_PERIOD_MS = 1800;

const labelText = (stand) => ChatLib.removeFormatting(stand.getCustomName()?.getString() ?? '').trim();
const isGone = (wolf) => wolf.isRemoved() || wolf.isDeadOrDying();
const volume = (box) => box.getXsize() * box.getYsize() * box.getZsize();

function overlap(boss, wolf) {
    const a = boss.getBoundingBox();
    const b = wolf.getBoundingBox();
    if (!a.intersects(b)) return 0;
    const smaller = Math.min(volume(a), volume(b));
    return smaller > 0 ? volume(a.intersect(b)) / smaller : 0;
}

function nearest(origin, entities) {
    let best = null;
    let distance = Infinity;
    for (const entity of entities) {
        const d = origin.distanceToSqr(entity);
        if (d >= distance) continue;
        best = entity;
        distance = d;
    }
    return best;
}

function bindSummon(world, label, expected) {
    // The stand usually spawns immediately after its wolf, even when their positions are out of sync.
    const previous = world.getEntity(label.getId() - 1);
    if (previous instanceof WolfEntity && previous.get(DataComponents.WOLF_VARIANT)?.is(expected)) return previous;

    const matching = [];
    const nearby = [];
    for (const wolf of world.getEntitiesOfClass(WolfEntity, label.getBoundingBox().inflate(BIND_REACH))) {
        const coat = wolf.get(DataComponents.WOLF_VARIANT);
        if (coat?.is(WolfVariants.SNOWY)) continue;
        if (coat?.is(expected)) matching.push(wolf);
        nearby.push(wolf);
    }
    return nearest(label, matching.length ? matching : nearby);
}

function ownerAbove(label, owners) {
    const box = label.getBoundingBox().inflate(1, 2, 1);
    return nearest(
        label,
        owners.filter((stand) => stand.getY() >= label.getY() && box.intersects(stand.getBoundingBox()))
    );
}

function updateRiding(state, summons, now) {
    const current = summons.get(state.riddenId)?.wolf;
    if (current && !isGone(current)) {
        if (overlap(state.boss, current) >= RIDING_EXIT) state.lastOverlap = now;
        if (now - state.lastOverlap <= RIDING_GRACE_MS) return;
    }

    state.riddenId = null;
    let bestShare = 0;
    for (const [id, summon] of summons) {
        if (summon.nearestBossId !== state.boss.getId() || isGone(summon.wolf)) continue;
        const share = overlap(state.boss, summon.wolf);
        if (share < RIDING_ENTER || share <= bestShare) continue;
        state.riddenId = id;
        state.lastOverlap = now;
        bestShare = share;
    }
}

class WolfSlayerHelper extends ModuleBase {
    constructor() {
        super({
            name: 'Wolf Slayer Helper',
            subcategory: 'Combat',
            description: 'Marks the Packmaster Soul and hides unpossessed wolves during Sven T5.',
            tooltip: 'Tracks each nearby T5 boss, including while it is hiding inside a summon.',
        });

        this.bosses = new Map();
        this.hiddenIds = new Set();
        this.hideSummons = this.addToggle('Hide Summons', null, 'Keep only the wolf each boss is possessing. Hide all summons when it leaves them.', true);
        this.showMarker = this.addToggle('Show Boss Marker', null, 'Show a double arrow through walls above each Packmaster Soul.', true);
        this.scale = this.addSlider('Marker Scale', 0.5, 3, 1, null, 'Size of the boss marker.');
        this.height = this.addSlider('Marker Height', -0.5, 2, 0.25, null, 'Height above the top of the hitbox in blocks.');
        this.bob = this.addSlider('Marker Bob', 0, 0.5, 0.1, null, 'Vertical movement in blocks. Set to 0 for a steady marker.');
        for (const slider of [this.scale, this.height, this.bob]) {
            slider.step = slider === this.bob ? 0.02 : 0.05;
            slider.precision = 2;
        }
        this.markerColor = new RenderColor(255, 255, 255, 255);
        this.addColorPicker('Marker Color', Color.WHITE, (color) => {
            this.markerColor = new RenderColor(color.getRed(), color.getGreen(), color.getBlue(), color.getAlpha());
        });

        this.on('tick', () => this.scan());
        this.on('worldUnload', () => this.reset());
        this.when(
            () => this.hideSummons.enabled && this.hiddenIds.size > 0,
            'renderEntity',
            (entity, partialTicks, event) => {
                if (this.hiddenIds.has(entity.toMC().getId())) cancel(event);
            },
            true
        );
        this.when(
            () => this.showMarker.enabled && this.bosses.size > 0,
            'postRenderWorld',
            () => this.renderMarkers(),
            true
        );
    }

    reset() {
        this.bosses.clear();
        this.hiddenIds.clear();
    }

    onDisable() {
        this.reset();
    }

    discoverBosses(world, player, now) {
        for (const [id, state] of this.bosses) {
            if (isGone(state.boss)) this.bosses.delete(id);
        }

        const area = player.getBoundingBox().inflate(DISCOVERY_REACH);
        const snowy = [];
        for (const wolf of world.getEntitiesOfClass(WolfEntity, area.inflate(BIND_REACH * 2))) {
            if (!isGone(wolf) && wolf.get(DataComponents.WOLF_VARIANT)?.is(WolfVariants.SNOWY)) snowy.push(wolf);
        }
        if (!snowy.some((wolf) => !this.bosses.has(wolf.getId()))) return;

        for (const label of world.getEntitiesOfClass(ArmorStandEntity, area)) {
            if (!labelText(label).includes(BOSS_NAME)) continue;
            const box = label.getBoundingBox().inflate(BIND_REACH * 2);
            const boss = nearest(
                label,
                snowy.filter((wolf) => box.intersects(wolf.getBoundingBox()))
            );
            if (!boss || this.bosses.has(boss.getId())) continue;
            this.bosses.set(boss.getId(), { boss, lastSeen: now, riddenId: null, lastOverlap: 0 });
        }
    }

    scan() {
        const world = World.getWorld();
        const player = Player.getPlayer();
        if (!world || !player || (!this.hideSummons.enabled && !this.showMarker.enabled) || !isSkyblock()) return this.reset();

        const now = Date.now();
        this.hiddenIds.clear();
        this.discoverBosses(world, player, now);
        if (!this.bosses.size) return;

        const { labels, owners, bossLabels } = this.collectLabels(world, now);
        for (const [id, state] of this.bosses) {
            if (now - state.lastSeen > BOSS_TIMEOUT_MS) this.bosses.delete(id);
        }
        if (!this.bosses.size || !this.hideSummons.enabled) return;

        const bosses = Array.from(this.bosses.values(), (state) => state.boss);
        const summons = new Map();
        for (const { label, variant } of labels) {
            const wolf = bindSummon(world, label, variant);
            if (!wolf || this.bosses.has(wolf.getId()) || summons.has(wolf.getId())) continue;
            summons.set(wolf.getId(), { wolf, label, nearestBossId: nearest(wolf, bosses).getId() });
        }

        const ridden = new Set();
        for (const state of this.bosses.values()) {
            updateRiding(state, summons, now);
            if (state.riddenId !== null) ridden.add(state.riddenId);
        }
        for (const [id, { label }] of summons) {
            if (!ridden.has(id)) {
                this.hiddenIds.add(id);
                this.hiddenIds.add(label.getId());
            }
            if (ridden.size || summons.size > 1) {
                const owner = ownerAbove(label, owners);
                if (owner) this.hiddenIds.add(owner.getId());
            }
        }
        for (const label of bossLabels) {
            const owner = ownerAbove(label, owners);
            if (owner) this.hiddenIds.delete(owner.getId());
        }
    }

    collectLabels(world, now) {
        const bosses = Array.from(this.bosses.values(), (state) => state.boss);
        const seen = new Set();
        const labels = [];
        const owners = [];
        const bossLabels = [];
        for (const boss of bosses) {
            const area = boss.getBoundingBox().inflate(SUMMON_REACH);
            for (const label of world.getEntitiesOfClass(ArmorStandEntity, area)) {
                if (seen.has(label.getId())) continue;
                seen.add(label.getId());
                const text = labelText(label);
                if (text.includes(BOSS_NAME)) {
                    this.bosses.get(nearest(label, bosses).getId()).lastSeen = now;
                    bossLabels.push(label);
                    continue;
                }
                if (!this.hideSummons.enabled || !text) continue;
                if (OWNER_LINE.test(text)) owners.push(label);
                for (const [name, variant] of SUMMON_VARIANTS) {
                    if (text.includes(name)) labels.push({ label, variant });
                }
            }
        }
        return { labels, owners, bossLabels };
    }

    renderMarkers() {
        if (!this.showMarker.enabled || !this.bosses.size) return;
        const renderer = mc.gameRenderer;
        const camera = renderer.getMainCamera?.() ?? renderer.mainCamera();
        const partialTicks = mc.getDeltaTracker().getGameTimeDeltaPartialTick(false);
        const offset = this.height.value + this.bob.value * Math.sin(((Date.now() % BOB_PERIOD_MS) / BOB_PERIOD_MS) * Math.PI * 2);
        const size = 0.15 * this.scale.value;
        const left = new Vec3d(camera.leftVector()).scale(size);
        const up = new Vec3d(camera.upVector()).scale(size);
        for (const { boss } of this.bosses.values()) {
            if (isGone(boss)) continue;
            const center = boss.getPosition(partialTicks).add(0, boss.getBbHeight() + offset, 0);
            for (const tip of [center, center.subtract(up)]) {
                const top = tip.add(up);
                Render3D.drawLines([top.add(left), tip, top.subtract(left)], this.markerColor, 3 * this.scale.value, false);
            }
        }
    }
}

new WolfSlayerHelper();

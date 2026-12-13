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
const BOSS_LABEL_HEIGHT = 3;
const OWNER_HEIGHT = 1.5;
const BOSS_TIMEOUT_MS = 10000;
const OWNERSHIP_HOLD_MS = 2000;
const RIDING_ENTER = 0.6;
const RIDING_EXIT = 0.35;
const RIDING_GRACE_MS = 1500;
const BOB_PERIOD_MS = 1800;

const labelText = (stand) => ChatLib.removeFormatting(stand.getCustomName()?.getString() ?? '').trim();
const isGone = (wolf) => wolf.isRemoved() || wolf.isDeadOrDying();
const hasCoat = (wolf, variant) => wolf.get(DataComponents.WOLF_VARIANT)?.is(variant);
const volume = (box) => box.getXsize() * box.getYsize() * box.getZsize();

function overlap(boss, wolf) {
    const a = boss.getBoundingBox();
    const b = wolf.getBoundingBox();
    if (!a.intersects(b)) return 0;
    const smaller = Math.min(volume(a), volume(b));
    return smaller > 0 ? volume(a.intersect(b)) / smaller : 0;
}

function resolveWolf(world, label, variant, tracked, box) {
    const previous = world.getEntity(label.getId() - 1);
    if (previous instanceof WolfEntity && hasCoat(previous, variant)) {
        return isGone(previous) || tracked.get(previous.getId())?.label ? null : previous;
    }

    // A wrong pairing would survive the whole fight. Retry when the wolves separate.
    let match = null;
    for (const wolf of world.getEntitiesOfClass(WolfEntity, box)) {
        if (tracked.get(wolf.getId())?.label || isGone(wolf) || !hasCoat(wolf, variant)) continue;
        if (match) return null;
        match = wolf;
    }
    return match;
}

function updateOwnership(summon, bosses, now) {
    if (bosses.has(summon.bossId) && now - summon.assignedAt < OWNERSHIP_HOLD_MS) return;
    const body = summon.wolf.getBoundingBox();
    const name = summon.label?.getBoundingBox();
    let closest = null;
    let distance = Infinity;
    for (const [id, { boss, area }] of bosses) {
        if (!area.intersects(body) && (!name || !area.intersects(name))) continue;
        const d = boss.distanceToSqr(summon.wolf);
        if (d >= distance) continue;
        closest = id;
        distance = d;
    }
    if (closest !== summon.bossId) {
        summon.bossId = closest;
        summon.assignedAt = now;
    }
}

function updateRiding(state, summons, now) {
    const bossId = state.boss.getId();
    const current = summons.get(state.riddenId);
    if (current?.bossId === bossId && !isGone(current.wolf)) {
        if (overlap(state.boss, current.wolf) >= RIDING_EXIT) state.lastOverlap = now;
        if (now - state.lastOverlap <= RIDING_GRACE_MS) return;
    }

    state.riddenId = null;
    let bestShare = 0;
    for (const [id, summon] of summons) {
        if (summon.bossId !== bossId || isGone(summon.wolf)) continue;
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
        this.summons = new Map();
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
        this.summons.clear();
        this.hiddenIds.clear();
    }

    onDisable() {
        this.reset();
    }

    discoverBosses(world, player, now, claimed) {
        const pending = [];
        for (const [id, state] of this.bosses) {
            const { boss, label } = state;
            if (isGone(boss) || !hasCoat(boss, WolfVariants.SNOWY)) {
                this.bosses.delete(id);
                continue;
            }

            state.area = boss.getBoundingBox().inflate(SUMMON_REACH);
            if (label && !label.isRemoved() && labelText(label).includes(BOSS_NAME)) {
                claimed.add(label.getId());
                if (state.area.intersects(label.getBoundingBox())) state.lastSeen = now;
            } else {
                state.label = null;
            }
            if (now - state.lastSeen > BOSS_TIMEOUT_MS) this.bosses.delete(id);
            else if (!state.label) pending.push(boss);
        }

        for (const wolf of world.getEntitiesOfClass(WolfEntity, player.getBoundingBox().inflate(DISCOVERY_REACH))) {
            if (!this.bosses.has(wolf.getId()) && !isGone(wolf) && hasCoat(wolf, WolfVariants.SNOWY)) pending.push(wolf);
        }

        // Follower Soul and Primal Soul share the boss's snowy coat.
        for (const boss of pending) {
            const area = boss.getBoundingBox().inflate(BIND_REACH, 0, BIND_REACH).expandTowards(0, BOSS_LABEL_HEIGHT, 0);
            for (const label of world.getEntitiesOfClass(ArmorStandEntity, area)) {
                if (claimed.has(label.getId()) || !labelText(label).includes(BOSS_NAME)) continue;
                const box = label.getBoundingBox().inflate(BIND_REACH, 0, BIND_REACH).expandTowards(0, -BOSS_LABEL_HEIGHT, 0);
                const match = resolveWolf(world, label, WolfVariants.SNOWY, this.bosses, box);
                if (match?.getId() !== boss.getId()) continue;
                const state = this.bosses.get(boss.getId()) ?? { boss, area: boss.getBoundingBox().inflate(SUMMON_REACH), riddenId: null, lastOverlap: 0 };
                state.label = label;
                state.lastSeen = now;
                this.bosses.set(boss.getId(), state);
                claimed.add(label.getId());
                break;
            }
        }
    }

    scan() {
        const world = World.getWorld();
        const player = Player.getPlayer();
        if (!world || !player || (!this.hideSummons.enabled && !this.showMarker.enabled) || !isSkyblock()) return this.reset();

        const now = Date.now();
        this.hiddenIds.clear();
        const claimed = new Set();
        this.discoverBosses(world, player, now, claimed);
        if (!this.bosses.size || !this.hideSummons.enabled) {
            this.summons.clear();
            for (const state of this.bosses.values()) state.riddenId = null;
            return;
        }

        const owners = this.bindSummons(world, claimed);
        for (const [id, summon] of this.summons) {
            updateOwnership(summon, this.bosses, now);
            if (summon.bossId === null) this.summons.delete(id);
        }
        for (const state of this.bosses.values()) updateRiding(state, this.summons, now);

        for (const [id, { bossId, label, owner }] of this.summons) {
            if (this.bosses.get(bossId).riddenId === id) continue;
            this.hiddenIds.add(id);
            if (label) this.hiddenIds.add(label.getId());
            if (owner) this.hiddenIds.add(owner.getId());
        }
        if (owners.length) this.updateOwnerLines(owners);
    }

    bindSummons(world, claimed) {
        for (const [id, summon] of this.summons) {
            const { wolf, label, variant } = summon;
            if (wolf.isRemoved() || !hasCoat(wolf, variant)) {
                this.summons.delete(id);
                continue;
            }
            if (label?.isRemoved()) summon.label = null;
            else if (label) claimed.add(label.getId());
        }

        for (const state of [...this.bosses.values(), ...this.summons.values()]) {
            if (state.owner?.isRemoved()) state.owner = null;
            else if (state.owner) claimed.add(state.owner.getId());
        }

        const owners = [];
        for (const { area } of this.bosses.values()) {
            for (const label of world.getEntitiesOfClass(ArmorStandEntity, area)) {
                const id = label.getId();
                if (claimed.has(id)) continue;
                claimed.add(id);
                const text = labelText(label);
                if (OWNER_LINE.test(text)) {
                    owners.push(label);
                    continue;
                }
                if (!text.includes('Wolf')) continue;
                for (const [name, variant] of SUMMON_VARIANTS) {
                    if (!text.includes(name)) continue;
                    const wolf = resolveWolf(world, label, variant, this.summons, label.getBoundingBox().inflate(BIND_REACH));
                    if (!wolf) break;
                    const summon = this.summons.get(wolf.getId()) ?? { wolf, variant };
                    summon.label = label;
                    this.summons.set(wolf.getId(), summon);
                    break;
                }
            }
        }
        return owners;
    }

    updateOwnerLines(owners) {
        const pending = [];
        for (const state of [...this.bosses.values(), ...this.summons.values()]) {
            if (state.owner || !state.label) continue;
            const box = state.label.getBoundingBox().inflate(1, 0, 1).expandTowards(0, OWNER_HEIGHT, 0);
            pending.push({ state, box, count: 0 });
        }

        // Only cache one-to-one pairs. An ambiguous line is safe to hide if every name below it is hidden.
        const matches = [];
        for (const owner of owners) {
            const bounds = owner.getBoundingBox();
            const below = pending.filter(({ box }) => box.intersects(bounds));
            for (const entry of below) entry.count++;
            if (below.length === 1) matches.push({ owner, entry: below[0] });
            if (below.length && below.every(({ state }) => this.hiddenIds.has(state.label.getId()))) this.hiddenIds.add(owner.getId());
        }
        for (const { owner, entry } of matches) {
            if (entry.count === 1) entry.state.owner = owner;
        }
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

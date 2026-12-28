import { ArmorStandEntity, DataComponents, WolfEntity, WolfVariants } from '../../../utils/Constants';
import { slayerOwner } from '../../../utils/slayer/GenericSlayerBoss';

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

export class PackmasterTracker {
    constructor() {
        this.bosses = new Map();
        this.summons = new Map();
        this.unpossessedIds = new Set();
    }

    reset() {
        this.bosses.clear();
        this.summons.clear();
        this.unpossessedIds.clear();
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

    scan(world, player, now, trackSummons = true) {
        this.unpossessedIds.clear();
        const claimed = new Set();
        this.discoverBosses(world, player, now, claimed);
        if (!this.bosses.size || !trackSummons) {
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
            this.unpossessedIds.add(id);
            if (label) this.unpossessedIds.add(label.getId());
            if (owner) this.unpossessedIds.add(owner.getId());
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
                if (OWNER_LINE.test(text) || slayerOwner(text)) {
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
            if (below.length && below.every(({ state }) => this.unpossessedIds.has(state.label.getId()))) this.unpossessedIds.add(owner.getId());
        }
        for (const { owner, entry } of matches) {
            if (entry.count === 1) entry.state.owner = owner;
        }
    }
}

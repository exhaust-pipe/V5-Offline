import { ArmorStandEntity, MCHand, Vec3d } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { area, getLoadedEntity } from '../../utils/Utils';
import { ServerboundInteractPacket } from '../../utils/Packets';
import { expectGui } from '../../utils/player/ExpectedActions';
import { clickSlot, closeInventory, getGuiName } from '../../utils/player/Inventory';

class MinionCollector extends ModuleBase {
    constructor() {
        super({
            name: 'Minion Collector',
            subcategory: 'Skills',
            description: 'Auto Collects Minions using Aura - Caution!',
            tooltip: 'Auto Collects Minions using Aura - Caution!',
        });

        this.collectedMinions = new Set();
        this.resetInteraction();

        this.when(
            () => this.enabled && area() === 'Private Island',
            'tick',
            () => {
                this._clickSlot();

                if (this.pendingMinion || Client.isInGui()) return;
                if (!this.interactionQueue.length) this.scanAndQueue();
                this.processQueue();
            },
            true
        );

        register('worldUnload', () => {
            this.collectedMinions.clear();
            this.resetInteraction();
        });
    }

    getMinionKey(entity) {
        if (!entity || entity.isDead()) return null;
        const x = Math.floor(entity.getX());
        const y = Math.floor(entity.getY());
        const z = Math.floor(entity.getZ());
        if (Math.hypot(Player.getX() - x, Player.getY() - y, Player.getZ() - z) >= 3) return null;
        const key = [x, y, z].join(',');
        if (this.collectedMinions.has(key)) return null;
        for (let i = 0; i <= 5; i++) {
            if (entity.getStackInSlot(i)) return key;
        }
        return null;
    }

    scanAndQueue() {
        this.interactionQueue = [];
        for (const entity of World.getAllEntitiesOfType(ArmorStandEntity)) {
            if (this.getMinionKey(entity)) this.interactionQueue.push(entity.toMC().getUUID());
        }
    }

    processQueue() {
        if (this.pendingMinion || Client.isInGui()) return;
        while (this.interactionQueue.length) {
            const uuid = this.interactionQueue.shift();
            const entity = getLoadedEntity(uuid);
            if (!(entity?.toMC() instanceof ArmorStandEntity)) continue;
            const key = this.getMinionKey(entity);
            if (!key) continue;

            this.pendingMinion = { uuid, key, at: Date.now() };
            expectGui(/\bMinion\b/i, this);
            this.rightClickMinion(entity);
            return;
        }
    }

    _clickSlot() {
        const pending = this.pendingMinion;
        if (!pending) return;

        const inGui = getGuiName()?.includes('Minion');
        if (this.lastCollection) {
            if (Date.now() - this.lastCollection < 500) return;
            if (inGui) closeInventory();
            this.pendingMinion = null;
            this.lastCollection = 0;
            return;
        }
        if (!inGui) {
            if (Date.now() - pending.at >= 3000 || !getLoadedEntity(pending.uuid)) this.pendingMinion = null;
            return;
        }

        if (clickSlot(48)) this.collectedMinions.add(pending.key);
        this.lastCollection = Date.now();
    }

    rightClickMinion(entity) {
        const ent = entity.toMC();
        const vec = new Vec3d(0.0, 0.5, 0.0);
        const packet = new ServerboundInteractPacket(ent.getId(), MCHand.MAIN_HAND, vec, false);
        Client.sendPacket(packet);
    }

    onDisable() {
        this.resetInteraction();
    }

    resetInteraction() {
        this.interactionQueue = [];
        this.pendingMinion = null;
        this.lastCollection = 0;
    }
}

new MinionCollector();

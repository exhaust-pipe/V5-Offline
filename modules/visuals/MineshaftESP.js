import { skyblockItemId } from '../../utils/BazaarOrders';
import { ArmorStandEntity, Vec3d } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { getArea, resetAreaCache } from '../../utils/TabListUtils';

const LITTLEFOOT = { name: 'Littlefoot', color: new RenderColor(85, 255, 85, 255) };
const CORPSES_BY_HELMET = new Map([
    ['LAPIS_ARMOR_HELMET', { name: 'Lapis Corpse', color: new RenderColor(85, 85, 255, 255) }],
    ['ARMOR_OF_YOG_HELMET', { name: 'Umber Corpse', color: new RenderColor(255, 170, 0, 255) }],
    ['MINERAL_HELMET', { name: 'Tungsten Corpse', color: new RenderColor(170, 170, 170, 255) }],
    ['VANGUARD_HELMET', { name: 'Vanguard Corpse', color: new RenderColor(85, 255, 255, 255) }],
]);

const inMineshaft = () => World.isLoaded() && /^(?:Glacite )?Mineshafts?$/i.test(getArea());

class MineshaftESP extends ModuleBase {
    constructor() {
        super({
            name: 'Mineshaft ESP',
            subcategory: 'Visuals',
            description: 'Highlights Littlefoot and frozen corpses in Glacite Mineshafts.',
        });

        this.targets = [];
        const scan = () => this.scanTargets();
        this.littlefootToggle = this.addToggle('Show Littlefoot', scan, 'Highlight Littlefoot in mineshafts', true);
        this.corpseToggle = this.addToggle('Show Corpses', scan, 'Highlight frozen corpses by type', true);

        this.on('step', scan).setFps(5);
        this.when(
            () => this.targets.length > 0 && inMineshaft(),
            'postRenderWorld',
            () => this.renderTargets(),
            true
        );
        this.on('worldUnload', () => {
            this.targets.length = 0;
            resetAreaCache();
        });
    }

    scanTargets() {
        this.targets.length = 0;
        if (!this.enabled || (!this.littlefootToggle.enabled && !this.corpseToggle.enabled) || !inMineshaft()) return;

        if (this.littlefootToggle.enabled) {
            for (const player of World.getAllPlayers()) {
                if (/^little ?foot$/i.test(player.getName().trim()) && !player.getUUID().equals(Player.getUUID())) {
                    this.targets.push({ entity: player, marker: LITTLEFOOT });
                }
            }
        }

        if (this.corpseToggle.enabled) {
            for (const stand of World.getAllEntitiesOfType(ArmorStandEntity)) {
                const marker = CORPSES_BY_HELMET.get(skyblockItemId(stand.getStackInSlot(5)));
                if (marker) this.targets.push({ entity: stand, marker });
            }
        }
    }

    renderTargets() {
        for (const { entity, marker } of this.targets) {
            if (entity.isDead()) continue;

            const pos = new Vec3d(entity.getRenderX(), entity.getRenderY(), entity.getRenderZ());
            // Marker armor stands can have a zero-sized hitbox.
            const width = Math.max(0.6, entity.getWidth());
            const height = Math.max(1, entity.getHeight());
            Render3D.drawSizedBox(pos, width, height, width, marker.color, false, 2, false);
            Render3D.drawText(marker.name, pos.add(0, height + 0.25, 0), 1.2, true, false, true);
        }
    }

    onDisable() {
        this.targets.length = 0;
    }
}

new MineshaftESP();

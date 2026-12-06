import { skyblockItemId } from '../../utils/BazaarOrders';
import { ArmorStandEntity, Vec3d } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { getArea, resetAreaCache } from '../../utils/TabListUtils';

const LITTLEFOOT = { name: 'Littlefoot', color: new RenderColor(135, 206, 235, 255) };
const CORPSES_BY_HELMET = new Map([
    ['LAPIS_ARMOR_HELMET', corpseMarker('Lapis Corpse', 85, 85, 255)],
    ['ARMOR_OF_YOG_HELMET', corpseMarker('Umber Corpse', 255, 170, 0)],
    ['MINERAL_HELMET', corpseMarker('Tungsten Corpse', 170, 170, 170)],
    ['VANGUARD_HELMET', corpseMarker('Vanguard Corpse', 85, 255, 255)],
]);
const MINESHAFT_AREA = /^(?:Glacite )?Mineshafts?$/i;
const inMineshaft = () => World.isLoaded() && MINESHAFT_AREA.test(getArea());
const getCorpseMarker = (stand) => CORPSES_BY_HELMET.get(skyblockItemId(stand.getStackInSlot(5)));

function corpseMarker(name, red, green, blue) {
    return { name, color: new RenderColor(red, green, blue, 255), fillColor: new RenderColor(red, green, blue, 80) };
}

class MineshaftESP extends ModuleBase {
    constructor() {
        super({
            name: 'Mineshaft ESP',
            subcategory: 'Visuals',
            description: 'Highlights Littlefoot and frozen corpses in Glacite Mineshafts.',
        });

        this.targets = [];
        this.hiddenCorpses = new Set();
        const scan = () => this.scanTargets();
        this.littlefootToggle = this.addToggle('Show Littlefoot', scan, 'Highlight Littlefoot in mineshafts', true);
        this.littlefootTracerToggle = this.addToggle('Show Littlefoot Tracer', null, 'Draw a line from the crosshair to Littlefoot', true);
        this.corpseToggle = this.addToggle('Show Corpses', scan, 'Highlight frozen corpses by type', true);
        this.corpseTracerToggle = this.addToggle('Show Corpse Tracers', null, 'Draw lines from the crosshair to highlighted corpses', false);
        this.nameToggle = this.addToggle('Show Name Labels', null, 'Display names above highlighted targets', false);
        this.hideOnClickToggle = this.addToggle('Hide Corpse on Right Click', null, 'Hide the clicked corpse highlight until you leave this mineshaft', true);

        // A mineshaft visit can end while ESP is turned off.
        register('step', scan).setFps(5);
        this.when(
            () => this.targets.length > 0 && inMineshaft(),
            'postRenderWorld',
            () => this.renderTargets(),
            true
        );
        this.on('playerInteract', (action, target, event) => {
            if (action.getName() === 'UseEntity' && !event.isCancelled()) this.hideClickedCorpse(target);
        });
        register('worldUnload', () => {
            if (!this.enabled && !this.hiddenCorpses.size) return;
            this.targets.length = 0;
            this.hiddenCorpses.clear();
            resetAreaCache();
        });
    }

    scanTargets() {
        if (!this.enabled && !this.hiddenCorpses.size) return;
        this.targets.length = 0;
        const area = World.isLoaded() ? getArea() : '';
        if (!MINESHAFT_AREA.test(area)) {
            if (area !== 'unknown') this.hiddenCorpses.clear();
            return;
        }
        if (!this.enabled) return;

        if (this.littlefootToggle.enabled) {
            for (const player of World.getAllPlayers()) {
                if (/^little ?foot$/i.test(player.getName().trim()) && !player.getUUID().equals(Player.getUUID())) {
                    this.targets.push({ entity: player, marker: LITTLEFOOT });
                }
            }
        }

        if (this.corpseToggle.enabled) {
            for (const stand of World.getAllEntitiesOfType(ArmorStandEntity)) {
                const marker = getCorpseMarker(stand);
                if (!marker) continue;

                const corpseId = stand.getUUID().toString();
                if (!this.hiddenCorpses.has(corpseId)) this.targets.push({ entity: stand, marker, corpseId });
            }
        }
    }

    hideClickedCorpse(entity) {
        if (!this.hideOnClickToggle.enabled || !this.corpseToggle.enabled || !inMineshaft()) return;
        if (!(entity.toMC() instanceof ArmorStandEntity) || entity.isDead() || !getCorpseMarker(entity)) return;

        const corpseId = entity.getUUID().toString();
        this.hiddenCorpses.add(corpseId);
        this.targets = this.targets.filter((target) => target.corpseId !== corpseId);
    }

    renderTargets() {
        for (const { entity, marker, corpseId } of this.targets) {
            if (entity.isDead()) continue;

            const pos = new Vec3d(entity.getRenderX(), entity.getRenderY(), entity.getRenderZ());
            // Marker armor stands can have a zero-sized hitbox.
            const width = Math.max(0.6, entity.getWidth());
            const height = Math.max(1, entity.getHeight());
            if (marker.fillColor) Render3D.drawSizedBox(pos, width, height, width, marker.fillColor, true, 1, false);
            Render3D.drawSizedBox(pos, width, height, width, marker.color, false, 2, false);
            const tracerToggle = corpseId ? this.corpseTracerToggle : this.littlefootTracerToggle;
            if (tracerToggle.enabled) Render3D.drawTracers([pos.add(0, height / 2, 0)], marker.color, 3, false);
            if (this.nameToggle.enabled) Render3D.drawText(marker.name, pos.add(0, height + 0.25, 0), 1.2, true, false, true);
        }
    }

    onDisable() {
        this.targets.length = 0;
    }
}

new MineshaftESP();

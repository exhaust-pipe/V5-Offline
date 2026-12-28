import { Color, Vec3d } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { isSkyblock, mc } from '../../utils/Utils';
import { PackmasterTracker } from './slayer/PackmasterTracker';

const BOB_PERIOD_MS = 1800;

class WolfSlayerHelper extends ModuleBase {
    constructor() {
        super({
            name: 'Wolf Slayer Helper',
            subcategory: 'Combat',
            description: 'Marks the Packmaster Soul and hides unpossessed wolves during Sven T5.',
            tooltip: 'Tracks each nearby T5 boss, including while it is hiding inside a summon.',
        });

        this.tracker = new PackmasterTracker();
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
        this.on('worldUnload', () => this.tracker.reset());
        this.when(
            () => this.hideSummons.enabled && this.tracker.unpossessedIds.size > 0,
            'renderEntity',
            (entity, partialTicks, event) => {
                if (this.tracker.unpossessedIds.has(entity.toMC().getId())) cancel(event);
            },
            true
        );
        this.when(
            () => this.showMarker.enabled && this.tracker.bosses.size > 0,
            'postRenderWorld',
            () => this.renderMarkers(),
            true
        );
    }

    onDisable() {
        this.tracker.reset();
    }

    scan() {
        const world = World.getWorld();
        const player = Player.getPlayer();
        if (!world || !player || (!this.hideSummons.enabled && !this.showMarker.enabled) || !isSkyblock()) return this.tracker.reset();

        this.tracker.scan(world, player, Date.now(), this.hideSummons.enabled);
    }

    renderMarkers() {
        if (!this.showMarker.enabled || !this.tracker.bosses.size) return;
        const renderer = mc.gameRenderer;
        const camera = renderer.getMainCamera?.() ?? renderer.mainCamera();
        const partialTicks = mc.getDeltaTracker().getGameTimeDeltaPartialTick(false);
        const offset = this.height.value + this.bob.value * Math.sin(((Date.now() % BOB_PERIOD_MS) / BOB_PERIOD_MS) * Math.PI * 2);
        const size = 0.15 * this.scale.value;
        const left = new Vec3d(camera.leftVector()).scale(size);
        const up = new Vec3d(camera.upVector()).scale(size);
        for (const { boss } of this.tracker.bosses.values()) {
            if (boss.isRemoved() || boss.isDeadOrDying()) continue;
            const center = boss.getPosition(partialTicks).add(0, boss.getBbHeight() + offset, 0);
            for (const tip of [center, center.subtract(up)]) {
                const top = tip.add(up);
                Render3D.drawLines([top.add(left), tip, top.subtract(left)], this.markerColor, 3 * this.scale.value, false);
            }
        }
    }
}

new WolfSlayerHelper();

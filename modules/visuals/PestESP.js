import { ArmorStandEntity, BatEntity, BP, DataComponents } from '../../utils/Constants';
import { ModuleBase } from '../../utils/ModuleBase';
import { getArea, resetAreaCache } from '../../utils/TabListUtils';
import { getGardenPestStatus } from '../../utils/Utils';

const SilverfishEntity = net.minecraft.world.entity.monster.Silverfish;
const HEAD_SLOT = net.minecraft.world.entity.EquipmentSlot.HEAD;
const PLAYER_HEAD = net.minecraft.world.item.Items.PLAYER_HEAD;
const PEST_SKINS = new Set(
    Object.values({
        Beetle: '70a1e836bf1968b2eaa4837227a19204f17295d870ee9e754bd6b6d60ddbed3c',
        Cricket: 'a24c69f96ce556221e195c8ef2bfad71ebf7f95f5ae914a484a8d0ec21672674',
        Dragonfly: '254aff4c0b2dce3a672349cc0ee9e6f3a9deebe4b3556e84611eca250a7821bf',
        Earthworm: '6403ba4027a333d8d2fd32ab59d1cfdbaa7d908d80d2381db2a69cbe65450ad8',
        EarthwormTail: 'fd40aa50905235b628e7379eb31fa45cd41b503f09721db3c437fcee39207dfc',
        FieldMouse: 'f379e09252817314bd0b694f7d53b48af2c7fa8499109802a41bb294d2f93e3e',
        Firefly: '4ce79e90adf34718f313ec24d6c6135b69b3788c618498446ccc83ca640c0b14',
        FireflyFlash: '3e52782d7f2aaee8af5ba2928fec7885e94879334c2296bc9e7e2dbc5418e58f',
        Fly: '9d90e777826a52461368e26d1b2e19bfa1ba582d602483e545f4124d0f731842',
        Locust: '4b24a482a32db1ea78fb98060b0c2fa4a373cbd18a68edddeb7419455a59cda9',
        LunarMoth: 'bee4fcc5aac27bdbb0be210df08b05bca5aebc89bf2821f608a55fd2cf0434be',
        Mite: 'be6baf6431a9daa2ca604d5a3c26e9a761d5952f0817174a4fe0b764616e21ff',
        Mosquito: '52a9fe05bc663efcd12e56a3ccc5ec035bf577b78708548b6f4ffcf1d30eccfe',
        Moth: '65485c4b34e5b5470be94de100e61f7816f81bc5a11dfdf0eccf890172da5d0a',
        PrayingMantis: '1e04bb6367caa4e88f5fd0ee80f0745d137a6060223dbbc42a16471fdf64bb83',
        Rat: 'a8abb471db0ab78703011979dc8b40798a941f3a4dec3ec61cbeec2af8cffe8',
        Slug: '7a79d0fd677b54530961117ef84adc206e2cc5045c1344d61d776bf8ac2fe1ba',
    })
);
const PEST_KILL_RADIUS_SQ = 12 ** 2;
const PEST_BOX_COLOR = new RenderColor(255, 0, 0, 100);
const PEST_TRACER_COLOR = new RenderColor(255, 0, 0, 255);

function inGarden() {
    if (!World.isLoaded()) return false;
    const area = getArea();
    if (area !== 'unknown') return /^(?:The )?Garden(?: Guest)?$/i.test(area);
    const { gardenPests, currentPlot } = getGardenPestStatus();
    return gardenPests !== null || currentPlot !== null;
}

export function getLoadedPests(entities = World.getAllEntities()) {
    return entities.filter((entity) => {
        if (!entity || entity.isDead()) return false;
        const mob = entity.toMC();
        return mob instanceof BatEntity || mob instanceof SilverfishEntity;
    });
}

export function getNearbyPest() {
    const eyes = Player.getPlayer()?.getEyePosition();
    if (!eyes) return null;

    let closest = null;
    let closestDistanceSq = PEST_KILL_RADIUS_SQ;
    getLoadedPests().forEach((entity) => {
        const dx = entity.getX() - eyes.x();
        const dy = entity.getY() - eyes.y();
        const dz = entity.getZ() - eyes.z();
        const distanceSq = dx * dx + dy * dy + dz * dz;
        if (distanceSq <= closestDistanceSq) {
            closest = entity;
            closestDistanceSq = distanceSq;
        }
    });
    return closest;
}

class PestESP extends ModuleBase {
    constructor() {
        super({
            name: 'Pest ESP',
            subcategory: 'Visuals',
            description: 'Scans and remembers pest locations even in distant chunks.',
        });

        this.persistentPests = new Map();
        this.skinMatches = new Map();
        this.on('step', () => this.scanPests()).setFps(5);
        this.on('postRenderWorld', (partialTicks) => this.renderPests(partialTicks));
        this.on('worldUnload', () => {
            this.clearPests();
            resetAreaCache();
        });
    }

    isPestHead(helmet) {
        if (!PLAYER_HEAD.equals(helmet.getItem())) return false;

        const profile = helmet.getComponents().get(DataComponents.PROFILE);
        if (!profile) return false;
        const gameProfile = profile.partialProfile();
        if (!gameProfile) return false;
        const textures = gameProfile.properties().get('textures').iterator();
        if (!textures.hasNext()) return false;

        const value = String(textures.next().value());
        if (!this.skinMatches.has(value)) {
            try {
                const url = JSON.parse(FileLib.decodeBase64(value)).textures?.SKIN?.url;
                this.skinMatches.set(value, typeof url === 'string' && PEST_SKINS.has(url.split('/').pop()));
            } catch (error) {
                this.skinMatches.set(value, false);
            }
        }
        return this.skinMatches.get(value);
    }

    scanPests() {
        if (!inGarden()) {
            this.persistentPests.clear();
            return;
        }

        const entities = World.getAllEntities();
        const pests = getLoadedPests(entities);
        const bodyBounds = pests.map((pest) => pest.toMC().getBoundingBox().inflate(0.4, 2, 0.4));
        for (const entity of entities) {
            const stand = entity.toMC();
            if (!(stand instanceof ArmorStandEntity) || entity.isDead()) continue;
            if (!this.isPestHead(stand.getItemBySlot(HEAD_SLOT))) continue;
            // A pest's head can still be tracked after its bat or silverfish leaves tracking range.
            const position = stand.position();
            if (!bodyBounds.some((box) => box.contains(position))) pests.push(entity);
        }

        const now = Date.now();
        const next = new Map();
        for (const pest of pests) {
            const entity = pest.toMC();
            const offset = entity instanceof ArmorStandEntity ? Math.max(0, pest.getEyeHeight() - 0.5) : 0;
            next.set(pest.getUUID().toString(), { entity, offset, position: entity.position().add(0, offset, 0), lastSeen: now });
        }
        for (const [id, pest] of this.persistentPests) {
            if (next.has(id) || now - pest.lastSeen >= 15_000) continue;
            if (World.getWorld().hasChunkAt(BP.containing(pest.position))) continue;
            pest.entity = null;
            next.set(id, pest);
        }
        this.persistentPests = next;
    }

    renderPests(partialTicks) {
        if (!this.persistentPests.size) return;
        const positions = [];
        for (const { entity, offset, position } of this.persistentPests.values()) {
            if (!entity) positions.push(position);
            else if (entity.isAlive()) positions.push(entity.getPosition(partialTicks).add(0, offset, 0));
        }
        Render3D.drawSizedBoxes(positions, 0.8, 0.8, 0.8, PEST_BOX_COLOR, true, 1, false);
        Render3D.drawTracers(positions, PEST_TRACER_COLOR, 2, false);
    }

    clearPests() {
        this.persistentPests.clear();
        this.skinMatches.clear();
    }

    onDisable() {
        this.clearPests();
    }
}

new PestESP();

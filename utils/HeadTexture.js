import { DataComponents } from './Constants';

const PLAYER_HEAD = net.minecraft.world.item.Items.PLAYER_HEAD;
const textures = new Map();

export function getHeadTexture(stack) {
    if (!PLAYER_HEAD.equals(stack.getItem())) return null;
    const profile = stack.getComponents().get(DataComponents.PROFILE);
    if (!profile) return null;
    const gameProfile = profile.partialProfile();
    if (!gameProfile) return null;
    const properties = gameProfile.properties().get('textures').iterator();
    if (!properties.hasNext()) return null;

    const value = String(properties.next().value());
    if (value.length > 4096) return null;
    if (!textures.has(value)) {
        let hash = null;
        try {
            const url = JSON.parse(FileLib.decodeBase64(value)).textures?.SKIN?.url;
            if (typeof url === 'string') hash = url.split('/').pop();
        } catch (error) {}
        if (textures.size >= 256) textures.clear();
        textures.set(value, hash);
    }
    return textures.get(value);
}

register('worldUnload', () => textures.clear());

import { MCHand } from '../Constants';
import { ServerboundUseItemOnPacket, ServerboundUseItemPacket } from '../Packets';
import { expectMenu, expectRotation, expectToolSync, isChestMenu, openMenu, recordBazaarProgress, recordMenuProgress } from './ExpectedActions';
import { clickItem, clickItems, clickSlot, closeInventory, ensureHeldSlot, findPhoneSlot, openInventory, setItemSlot, swapInventoryStep } from './Inventory';
import { clickOrderSlot, clickTradeSlot } from './TradeSync';

export { clickItem, clickItems, clickSlot, closeInventory, ensureHeldSlot, findPhoneSlot, openInventory, setItemSlot, swapInventoryStep };
export { clickOrderSlot, clickTradeSlot, recordBazaarProgress };
export { expectMenu, expectRotation, expectToolSync, isChestMenu, openMenu, recordMenuProgress };

const commandMenus = new Map([
    ['pets', /\bPets\b/i],
    ['anvil', /^Anvil$/i],
    ['stats', /Stats & Equipment/i],
    ['hotm', /Heart of the Mountain/i],
    ['managebazaarorders', /\bBazaar Orders\b/i],
    ['trades', /^Trades$/i],
    ['loadouts', /\(1\/3\) Loadouts/i],
]);

function commandMenu(command) {
    const name = String(command).trim().toLowerCase();
    return /^bz(?:\s|$)/.test(name) ? /\bBazaar\b/i : commandMenus.get(name);
}

export function sendClientCommand(command) {
    return ChatLib.command(command, true);
}

export function sendCommand(command, owner = null, menu = null) {
    if (!owner) return ChatLib.command(command);
    return openMenu(owner, menu ?? commandMenu(command), () => ChatLib.command(command));
}

export function useItem(owner = null, menu = null) {
    if (!menu) return Client.rightClick();
    return openMenu(owner, menu, () => Client.rightClick());
}

export const ABIPHONE_MENU = /\bAbiphone\b/i;

export function useAbiphone(owner, slot) {
    if (Player.getHeldItemIndex() !== slot || !ABIPHONE_MENU.test(ChatLib.removeFormatting(Player.getHeldItem()?.getName() || ''))) return false;
    useItem(owner, ABIPHONE_MENU);
    return true;
}

export function useItemAt(yaw, pitch) {
    Client.sendSequencedPacket((sequence) => new ServerboundUseItemPacket(MCHand.MAIN_HAND, sequence, yaw, pitch));
}

export function useItemOn(hitResult, owner = null, menu = null) {
    return openMenu(owner, menu, () => Client.sendSequencedPacket((sequence) => new ServerboundUseItemOnPacket(MCHand.MAIN_HAND, hitResult, sequence)));
}

export function holdUse(pressed) {
    Client.setKey('rightclick', pressed);
}

export function clickMenuSlot(slot, owner, menu, shift = false, button = 'LEFT') {
    return openMenu(owner, menu, () => clickSlot(slot, shift, button));
}

export function closeScreen() {
    Client.currentGui?.close();
}

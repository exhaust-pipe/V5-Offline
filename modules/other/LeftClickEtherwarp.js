import { ModuleBase } from '../../utils/ModuleBase';
import { useItem } from '../../utils/player/Actions';

class LeftClickEtherwarp extends ModuleBase {
    constructor() {
        super({
            name: 'Leftclick Etherwarp',
            subcategory: 'Other',
            description: 'Allows etherwarping with leftclick',
            tooltip: 'allows etherwarping with leftclick',
        });

        this.clickStart = Infinity;
        this.waitDuration = 50;

        this.on('tick', () => this.onTick());
        this.on('clicked', (x, y, button, isPressed) => this.onClick(button, isPressed));
        this.on('worldUnload', () => this.cancelClick());
    }

    onTick() {
        if (this.clickStart === Infinity) return;
        if (Client.isInGui() || !this.hasAspectHeld()) return this.cancelClick();
        if (Date.now() - this.clickStart <= this.waitDuration) return;
        useItem();
        this.cancelClick();
    }

    onClick(button, isPressed) {
        if (Client.isInGui()) return;
        if (button != 0) return;
        if (isPressed) {
            if (this.hasAspectHeld()) {
                Client.setKey('shift', true);
                this.clickStart = Date.now();
            }
        }
    }

    hasAspectHeld() {
        const name = Player.getHeldItem()?.getName();
        return name?.includes('Aspect of the Void') || name?.includes('Aspect of the End');
    }

    onDisable() {
        this.cancelClick();
    }

    cancelClick() {
        if (this.clickStart === Infinity) return;
        this.clickStart = Infinity;
        Client.setKey('shift', false);
    }
}

new LeftClickEtherwarp();

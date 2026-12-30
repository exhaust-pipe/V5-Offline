import { TypingState } from '../../gui/Utils';
import { ModuleBase } from '../../utils/ModuleBase';
import { ClientboundOpenScreenPacket, ServerboundContainerClickPacket } from '../../utils/Packets';

class InventoryWalk extends ModuleBase {
    constructor() {
        super({
            name: 'Inventory Walk',
            subcategory: 'Other',
            description: 'Use at your own risk!\nTested on 150 ping and no ban but idk',
            tooltip: 'Use at your own risk.',
        });

        this.clicked = false;
        this.time = 0;
        this.lastPacketTime = Date.now();
        this.actionToken = 0;
        this.keybinds = [
            new KeyBind(Client.getMinecraft().options.keyUp),
            new KeyBind(Client.getMinecraft().options.keyLeft),
            new KeyBind(Client.getMinecraft().options.keyRight),
            new KeyBind(Client.getMinecraft().options.keyDown),
            new KeyBind(Client.getMinecraft().options.keyJump),
            new KeyBind(Client.getMinecraft().options.keySprint),
            new KeyBind(Client.getMinecraft().options.keyShift),
        ];

        this.on('tick', () => {
            if (!Client.isInGui()) this.clicked = false;
            if (Client.isInChat() || (Client.isInGui() && TypingState.isTyping)) return;
            const sincePing = Date.now() - this.lastPacketTime;
            if ((!this.clicked && sincePing < 100) || Date.now() > this.time + 350 + sincePing) {
                const token = this.actionToken;
                this.scheduleTask(() => {
                    if (token !== this.actionToken || Client.isInChat() || (Client.isInGui() && TypingState.isTyping)) return;
                    this.keybinds.forEach((keybind) => {
                        const down = keybind.isPhysicalKeyDown();
                        if (down) keybind.setState(down);
                    });
                });
            } else {
                this.keybinds.forEach((keybind) => {
                    keybind.setState(false);
                });
            }
        });

        this.on('packetSent', () => {
            this.actionToken++;
            this.clicked = true;
            this.time = Date.now();
            this.keybinds.forEach((keybind) => {
                keybind.setState(false);
            });
        }).setFilteredClass(ServerboundContainerClickPacket);

        this.on('packetReceived', () => {
            this.clicked = false;
            const token = this.actionToken;
            this.scheduleTask(() => {
                if (token !== this.actionToken || TypingState.isTyping) return;
                this.keybinds.forEach((keybind) => {
                    const down = keybind.isPhysicalKeyDown() && !Client.isInChat();
                    keybind.setState(down);
                });
            });
        }).setFilteredClass(ClientboundOpenScreenPacket);

        this.on('packetReceived', () => {
            this.lastPacketTime = Date.now();
        });
        this.on('worldUnload', () => this.resetKeys());
    }

    onDisable() {
        this.resetKeys();
    }

    resetKeys() {
        this.actionToken++;
        this.clicked = false;
        this.time = 0;
        this.lastPacketTime = Date.now();
        this.keybinds.forEach((keybind) => keybind.setState(false));
    }
}

new InventoryWalk();

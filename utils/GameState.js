const NativeGameState = Java.type('com.chattriggers.ctjs.api.client.GameState');
const TitleScreen = net.minecraft.client.gui.screens.TitleScreen;
const JoinMultiplayerScreen = net.minecraft.client.gui.screens.multiplayer.JoinMultiplayerScreen;

class GameStateTracker {
    constructor() {
        this.listeners = [];
        this.current = this.normalize(NativeGameState.getCurrent());
        register('gameStateChanged', (event) => {
            const snapshot = this.normalize(event);
            this.current = snapshot;
            this.listeners.slice().forEach(({ callback }) => {
                try {
                    callback(snapshot);
                } catch (e) {
                    console.error(`Game state listener: ${e}\n${e.stack}`);
                }
            });
        });
    }

    normalize(event) {
        return Object.freeze({
            id: Number(event.id),
            state: String(event.state),
            cause: String(event.cause),
            source: String(event.source),
            reason: String(event.reason),
            server: String(event.server),
        });
    }

    subscribe(callback, priority = 0) {
        const entry = { callback, priority };
        this.listeners.push(entry);
        this.listeners.sort((a, b) => b.priority - a.priority);
        return () => {
            this.listeners = this.listeners.filter((listener) => listener !== entry);
        };
    }

    disconnect(reason, source = 'script') {
        Client.disconnect(String(reason), String(source));
    }

    connect(address, source = 'script') {
        const parsed = net.minecraft.client.multiplayer.resolver.ServerAddress.parseString(address);
        Client.connect(String(parsed.getHost()), parsed.getPort(), source);
    }

    // The scheduler already validated this operation on the client thread. Client.connect/disconnect
    // would enqueue it a second time, leaving a tick in which the user can cancel or switch worlds.
    disconnectNow(reason, source) {
        const world = World.getWorld();
        if (!world) return;
        const mc = Client.getMinecraft();
        const server = mc.getCurrentServer();
        const title = new TitleScreen();
        const screen = mc.isLocalServer()
            ? title
            : server && server.isRealm()
              ? new com.mojang.realmsclient.RealmsMainScreen(title)
              : new JoinMultiplayerScreen(title);
        Client.setMacroEnabled(false);
        NativeGameState.markActive('script', source);
        world.disconnect(net.minecraft.network.chat.Component.literal(reason));
        Client.setCurrentScreen(screen);
    }

    connectNow(address, source) {
        const parsed = net.minecraft.client.multiplayer.resolver.ServerAddress.parseString(address);
        const server = new net.minecraft.client.multiplayer.ServerData('Server', address, net.minecraft.client.multiplayer.ServerData$Type.OTHER);
        NativeGameState.withConnectingSource(source, () => {
            net.minecraft.client.gui.screens.ConnectScreen.startConnecting(
                new JoinMultiplayerScreen(new TitleScreen()),
                Client.getMinecraft(),
                parsed,
                server,
                false,
                null
            );
        });
    }
}

export const GameState = new GameStateTracker();

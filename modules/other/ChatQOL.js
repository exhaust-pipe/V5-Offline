import { ModuleBase } from '../../utils/ModuleBase';
import { sendCommand } from '../../utils/player/Actions';

class ChatQOL extends ModuleBase {
    constructor() {
        super({
            name: 'ChatQOL',
            subcategory: 'Other',
            description: 'Chat QOL features like duplicate stacking and chat filter bypass.',
            tooltip: 'Duplicate message stacking + chat bypass',
            showEnabledToggle: false,
        });

        this.CHAT_PATCH = false;
        this.CHAT_BYPASS = false;

        this.addToggle(
            'Chat Patch',
            (v) => {
                this.CHAT_PATCH = !!v;
                if (!v) this.lastMessageContent = null;
            },
            'Stacks duplicate chat messages with a counter (x2, x3, ...)',
            false
        );
        this.addToggle(
            'Chat Bypass',
            (v) => {
                this.CHAT_BYPASS = !!v;
                if (!v) this.resetBypass();
            },
            'Bypasses blocked chat messages by replacing some characters',
            false
        );

        this.lastMessageContent = null;
        this.lastCounter = 1;
        this.bypassDict = {
            a: 'а',
            e: 'е',
            o: 'о',
            p: 'р',
            c: 'с',
            y: 'у',
            x: 'х',
            i: 'і',
            j: 'ј',
            A: 'А',
            E: 'Е',
            O: 'О',
            P: 'Р',
            C: 'С',
            Y: 'Ү',
            X: 'Х',
            I: 'І',
            J: 'Ј',
        };

        this.resetBypass();
        register('worldUnload', () => {
            this.lastMessageContent = null;
            this.resetBypass();
        });

        this.registerChatPatch();
        this.registerChatBypass();
    }

    resetBypass() {
        this.blockDetectedUntil = 0;
        this.ignoreDashesUntil = 0;
        this.lastMessage = '';
    }

    registerChatPatch() {
        const McText = net.minecraft.network.chat.Component;

        register('chat', (event) => {
            if (!this.CHAT_PATCH) return;

            const currentMsgRaw = event.message.getUnformattedText();

            if (currentMsgRaw.toLowerCase() === this.lastMessageContent?.toLowerCase()) {
                cancel(event);
                this.lastCounter++;

                const escapedMsg = currentMsgRaw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const deleteRegex = new RegExp(`^${escapedMsg}( §7\\(x\\d+\\))?$`);

                ChatLib.deleteChat(deleteRegex);

                const newText = event.message.copy().append(McText.literal(` §7(x${this.lastCounter})`));
                const chatHud = Client.getChatGui();
                if (!chatHud) return;
                chatHud.addClientSystemMessage(newText);
                return;
            }

            this.lastMessageContent = currentMsgRaw;
            this.lastCounter = 1;
        });
    }

    registerChatBypass() {
        register('messageSent', (message) => {
            if (!this.CHAT_BYPASS) return;

            this.lastMessage = message;
            this.ignoreDashesUntil = Date.now() + 200;
        });

        register('chat', (message, event) => {
            if (!this.CHAT_BYPASS) return;

            let blockedText = ChatLib.removeFormatting(message);
            blockedText = blockedText.trim();

            if (blockedText === '-----------------------------------------' && Date.now() < this.ignoreDashesUntil) return cancel(event);

            const match = blockedText.match(/We blocked your comment "(.+)" because/);
            if (match && this.lastMessage && Date.now() >= this.blockDetectedUntil) {
                const blockedMessage = match[1];
                this.blockDetectedUntil = Date.now() + 1000;

                const bypassedMessage = this.bypassChat(blockedMessage);

                if (this.lastMessage.startsWith('/')) {
                    sendCommand(this.lastMessage.slice(1).replace(blockedMessage, bypassedMessage));
                } else {
                    ChatLib.say(bypassedMessage);
                }

                cancel(event);
            }
        }).setCriteria('${message}');
    }

    bypassChat(message) {
        return Array.from(message, (char) => this.bypassDict[char] || char).join('');
    }
}

new ChatQOL();

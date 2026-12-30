import { ClientboundSystemChatPacket } from '../../utils/Packets';
import { Failsafe } from '../Failsafe';
import FailsafeUtils from '../FailsafeUtils';

const isWordChar = (char) => !!char && /[a-z0-9_]/.test(char);

function matches(text, word) {
    if (!word) return false;
    for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
        if (isWordChar(word[0]) && isWordChar(text[i - 1])) continue;
        if (isWordChar(word[word.length - 1]) && isWordChar(text[i + word.length])) continue;
        return true;
    }
    return false;
}

class ChatMentionFailsafe extends Failsafe {
    constructor() {
        super();
        register('packetReceived', (packet, event) => {
            if (event.isCancelled() || packet.overlay() || !this.isActive() || this.disabled || !FailsafeUtils.isEnabled('Chat Mention')) return;
            const fullMessage = ChatLib.removeFormatting(String(packet.content().getString())).trim();
            const colon = fullMessage.indexOf(':');
            if (colon < 1 || /^(?:\[(?:NPC|FEAR|Coflnet)\]|To\s)/i.test(fullMessage)) return;

            const { chatKeywords, ignoredPlayers } = FailsafeUtils.settings;
            const self = String(Player.getName() || '').toLowerCase();
            const sender = fullMessage
                .slice(0, colon)
                .trim()
                .toLowerCase()
                .match(/([a-z0-9_]+)$/)?.[1];
            if (sender === self || ignoredPlayers.has(sender)) return;
            const body = fullMessage.slice(colon + 1).toLowerCase();
            const blockedWord = chatKeywords.find((word) => matches(body, word)) || (matches(body, self) ? self : null);
            if (!blockedWord) return;
            this.schedule(null, (runs) =>
                FailsafeUtils.reportTrigger({
                    runs,
                    type: 'Chat Mention',
                    reason: `Someone mentioned "${blockedWord}" in chat.`,
                    intensity: 30,
                    details: { blockedWord, fullMessage, isHigh: true },
                })
            );
        }).setFilteredClass(ClientboundSystemChatPacket);
    }
}

new ChatMentionFailsafe();

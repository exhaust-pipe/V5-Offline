import { ModuleBase } from '../../utils/ModuleBase';
import { sendCommand } from '../../utils/player/Actions';

class AutoConversation extends ModuleBase {
    constructor() {
        super({
            name: 'Auto Conversation',
            subcategory: 'Other',
            description: 'auto clicks on npc options in conversations',
        });

        this.autoSelect = true;

        this.on('chat', (event) => {
            if (!this.enabled) return;
            const unformatted = event.message.getUnformattedText().trim();
            if (!unformatted.startsWith('[NPC]') && !unformatted.startsWith('Select an option:')) return;
            const getAllClickEvents = (comp) => {
                let commands = [];
                if (!comp) return commands;

                const style = comp.getStyle();
                const clickEvent = style ? style.getClickEvent() : null;

                if (clickEvent && clickEvent.action().name() === 'RUN_COMMAND') {
                    let value = null;

                    try {
                        value = clickEvent.command();
                    } catch (e) {
                        console.error(e);
                    }

                    if (value) commands.push(value);
                }

                const siblings = comp.getSiblings?.() || [];
                for (const sibling of siblings) {
                    commands = commands.concat(getAllClickEvents(sibling));
                }

                return commands;
            };

            const commands = getAllClickEvents(event.message);
            if (commands.length === 0) return;

            if (commands.length === 1 || this.autoSelect) {
                this.scheduleTask(() => {
                    if (commands.length === 1 || this.autoSelect) sendCommand(commands[0].replace(/^\//, ''), this);
                });
            }
        });

        this.addToggle(
            'Select First (if multiple)',
            (v) => (this.autoSelect = v),
            'Automatically select the first option if multiple are present',
            this.autoSelect
        );
    }
}

new AutoConversation();

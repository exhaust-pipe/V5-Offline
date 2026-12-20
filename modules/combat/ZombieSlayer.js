import { ClientboundBlockUpdatePacket, ClientboundSectionBlocksUpdatePacket } from '../../utils/Packets';
import { HubSlayerMacro } from '../../utils/slayer/HubSlayerMacro';
import { AtonedHorrorBoss } from './slayer/AtonedHorrorBoss';
import { AtonedHorrorStats } from './slayer/AtonedHorrorStats';

class ZombieSlayer extends HubSlayerMacro {
    constructor() {
        super({
            type: 'Zombie',
            description: 'Hunt Revenant Horrors I-IV and Atoned Horrors V in the Crypts.',
            boss: 'Revenant Horror',
            maxTier: 5,
            bossModules: { 5: AtonedHorrorBoss },
            area: 'Crypts',
            destination: [-146, 56, -100],
            names: ['Crypt Ghoul', 'Golden Ghoul', 'Revenant Sycophant', 'Revenant Champion', 'Deformed Revenant', 'Atoned Champion', 'Atoned Revenant'],
            checkVisibility: false,
            boundaryCheck: (x, y, z) => x >= -180 && x <= -30 && y >= 30 && y <= 67 && z >= -160 && z <= -55,
        });
        const option = (title, description, initial, requiresSurvival = false) => {
            const toggle = this.addToggle(title, null, description + ' Applies on next start.', initial);
            Object.defineProperty(toggle, 'visible', { get: () => this.tier === 5 && (!requiresSurvival || this.survival.enabled) });
            return toggle;
        };
        this.survival = option('T5 Survival', 'Dodge TNT and evacuate Thermonuclear. Turn off to use the previous T5 strategy.', true);
        this.healing = option('T5 Auto Healing', 'Use a healing wand or Zombie Sword from the hotbar when enough Vitality is visible.', true, true);
        this.diagnostics = option('T5 Diagnostics', 'Save local fight summaries and recent movement to V5Config/ZombieT5.jsonl.', false);

        this.t5Events = [
            register('actionBar', (text) => {
                const boss = this.bossModule;
                if (boss && boss.tracker) boss.gear.readVitals(ChatLib.removeFormatting(text));
            })
                .setCriteria('${text}')
                .unregister(),
            register('packetReceived', (packet) => {
                const tracker = this.bossModule?.tracker;
                if (tracker) tracker.blockUpdate(packet.getPos(), packet.getBlockState());
            })
                .setFilteredClass(ClientboundBlockUpdatePacket)
                .unregister(),
            register('packetReceived', (packet) => {
                const tracker = this.bossModule?.tracker;
                if (tracker) packet.runUpdates((pos, state) => tracker.blockUpdate(pos, state));
            })
                .setFilteredClass(ClientboundSectionBlocksUpdatePacket)
                .unregister(),
        ];
    }

    onEnable() {
        const t5 = this.tier === 5;
        const survival = t5 && this.survival.enabled;
        const healing = survival && this.healing.enabled;
        this.stats = t5 && this.diagnostics.enabled ? new AtonedHorrorStats(survival, healing) : null;
        Object.assign(this.config, {
            immediateBoss: survival,
            restoreDisplacedItem: healing,
            survival,
            healing,
            stats: this.stats,
        });
        super.onEnable();
        if (this.enabled && (survival || this.stats)) this.t5Events.forEach((event) => event.register());
    }

    onDisable() {
        this.t5Events.forEach((event) => event.unregister());
        this.stats?.finish('interrupted');
        super.onDisable();
    }

    startCombat(phase, newQuest = false) {
        super.startCombat(phase, newQuest);
        if (!this.stats) return;
        if (this.pendingBoss || this.bossModule.origin || (this.phoneSwap && this.inBossPhase())) this.stats.begin();
        else if (newQuest) this.stats.finish('interrupted');
    }

    onPlayerDeath(message) {
        if (this.stats && this.questVerified && this.inBossPhase()) this.stats.begin();
        this.stats?.finish('death');
        super.onPlayerDeath(message);
    }

    recoverSlayer(reason, questFailed = false) {
        this.stats?.finish(questFailed ? 'failure' : 'timeout');
        super.recoverSlayer(reason, questFailed);
    }

    finishQuest() {
        this.stats?.finish('kill');
        super.finishQuest();
    }

    onWorldChange() {
        this.stats?.finish('interrupted');
        super.onWorldChange();
    }
}

new ZombieSlayer();

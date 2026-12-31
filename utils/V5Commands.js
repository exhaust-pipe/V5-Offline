import { sendClientCommand, sendCommand } from './player/Actions';
import { Chat } from './Chat';
import { File } from './Constants';
import { isDeveloperModeEnabled, setDeveloperModeEnabled } from './DeveloperModeState';
import { GameState } from './GameState';
import { ServerInfo } from './player/ServerInfo';
import { togglePiP } from './PiP';
import { formatDurationMs, parseDurationMs } from './TimeUtils';

const commandRegistry = new Map();
let developerModeEnableConfirmationPending = false;

const callCommand = function (name) {
    const handler = commandRegistry.get(name)?.handler;
    let args = Array.prototype.slice.call(arguments, 1);

    try {
        if (args.length === 1 && typeof args[0] === 'string') args = args[0].trim().split(/\s+/).filter(Boolean);
        handler(...args);
    } catch (error) {
        Chat.message(`&cInternal command failed: &f${name}`);
        console.error('V5 command execution failed:', name, error);
    }
};

const addCommands = (commands) => {
    const { argument, exec, literal } = Commands;
    const children = new Map();

    const addArguments = (command, index = 0) => {
        const argumentTypes = command.argumentTypes || [];
        if (index >= argumentTypes.length) {
            exec((args) => callCommand(command.name, ...argumentTypes.map((_, argumentIndex) => args[`arg${argumentIndex}`])));
            return;
        }

        const typeFactory = Commands[argumentTypes[index]];
        argument(`arg${index}`, typeFactory(), () => addArguments(command, index + 1));
    };

    commands.forEach((command) => {
        const [head, ...tail] = command.parts;
        if (!children.has(head)) children.set(head, []);
        children.get(head).push({ ...command, parts: tail });
    });

    children.forEach((childCommands, name) => {
        literal(name, () => {
            const command = childCommands.find(({ parts }) => !parts.length);
            if (command) {
                exec(() => callCommand(command.name));
                if (command.argumentTypes?.length) addArguments(command);
            }

            addCommands(childCommands.filter(({ parts }) => parts.length));
        });
    });
};

export const registerV5Commands = () => {
    const { buildCommand, exec, redirect, registerCommand } = Commands;
    const v5Node = buildCommand('v5', () => {
        exec(() => callCommand('gui'));
        addCommands(Array.from(commandRegistry.entries(), ([name, command]) => ({ name, parts: name.split(' '), ...command })));
    });

    v5Node.register();
    registerCommand('V5', () => redirect(v5Node));
};

export const v5Command = (name, handler, argumentTypes = []) => {
    commandRegistry.set(name, { handler, argumentTypes });
};

v5Command('help', () => {
    Chat.message('&bV5 Commands:');
    for (const name of Array.from(commandRegistry.keys()).sort()) Chat.message(`&7/v5 ${name}`);
});

v5Command('config', () => {
    FileLib.open(new File(Client.getMinecraft().gameDirectory, 'config/ChatTriggers/modules/V5Config'));
});

const showServerInfo = () => {
    const { tps, ping } = ServerInfo.getServerInfo();
    const toColor = (value) => {
        const hex = Number(value).toString(16).padStart(6, '0');
        return `§x§${hex[0]}§${hex[1]}§${hex[2]}§${hex[3]}§${hex[4]}§${hex[5]}`;
    };
    Chat.message(`TPS ${toColor(ServerInfo.getTpsColor(tps))}${tps}&f | Ping ${toColor(ServerInfo.getPingColor(ping))}${ping}ms`);
};

v5Command('tps', showServerInfo);
v5Command('ping', showServerInfo);

let activeTimer = null;

const timerStep = register('step', () => {
    if (!activeTimer || Date.now() < activeTimer.deadline) return;

    const { action } = activeTimer;
    clearTimer();
    if (action === 'closegame') Client.getMinecraft().stop();
    else if (Client.getConnection()) GameState.disconnect('V5 timer expired', 'timer');
    else Chat.message('&cTimer expired while offline.');
})
    .setFps(20)
    .unregister();

function clearTimer() {
    activeTimer = null;
    timerStep.unregister();
}

const showTimerHelp = () => {
    Chat.message('&7/v5 timer <duration> <leave|closegame>');
    Chat.message('&7/v5 timer cancel');
    Chat.message('&7Use d, h, m, or s. Combine units or use decimals.');
    Chat.message('&7/v5 timer 3m 15s leave &8| &7/v5 timer 3.25m closegame');
    Chat.message('&7A new timer replaces the active timer.');
};

v5Command('timer help', showTimerHelp);
v5Command('timer cancel', () => {
    if (!activeTimer) return Chat.message('&cThere is no active timer.');
    clearTimer();
    Chat.message('&aTimer cancelled.');
});

v5Command(
    'timer',
    (...args) => {
        if (args.length < 2) return showTimerHelp();

        const action = args.pop().toLowerCase();
        if (action !== 'leave' && action !== 'closegame') return Chat.message('&cInvalid action. Choose leave or closegame.');

        const duration = parseDurationMs(args.join(' '));
        const deadline = Date.now() + duration;
        if (duration === null || !Number.isSafeInteger(deadline)) return Chat.message('&cInvalid duration. Use /v5 timer help for examples.');

        activeTimer = { action, deadline };
        if (!timerStep.isRegistered()) timerStep.register();
        Chat.message(`&aTimer set to ${action === 'leave' ? 'leave the server' : 'close the game'} in ${formatDurationMs(duration)}.`);
    },
    ['greedyString']
);

v5Command('pip', () => {
    togglePiP();
});

v5Command(
    'mining gemstone',
    (...args) => {
        if (!args.length) return Chat.message('&cUsage: &7/v5 mining gemstone <args>');
        sendCommand(`gemstone ${args.join(' ')}`);
    },
    ['greedyString']
);

v5Command('visuals gif list', () => sendCommand('gif list'));
v5Command(
    'visuals gif pick',
    (index) => {
        if (index === undefined) return Chat.message('&cUsage: &7/v5 visuals gif pick <index>');
        sendCommand(`gif pick ${index}`);
    },
    ['integer']
);
v5Command('visuals gif toggle', () => sendCommand('gif toggle'));

const setDeveloperMode = (enabled) => {
    if (!enabled) {
        developerModeEnableConfirmationPending = false;
        if (!isDeveloperModeEnabled()) return Chat.message('&cDeveloper Mode is already disabled.');

        setDeveloperModeEnabled(false);
        Chat.message('&aDeveloper Mode disabled.');
        sendClientCommand('ct load');
        return;
    }

    if (isDeveloperModeEnabled()) return Chat.message("&cDeveloper Mode enabled. Run '/V5 developerMode false' to disable.");

    if (!developerModeEnableConfirmationPending) {
        developerModeEnableConfirmationPending = true;
        Chat.message(
            '&cDeveloper Mode should only be enabled if you know what your doing. It will disable auto updates, unlock WIP modules, and potentially ban you.'
        );
        Chat.message("&cRun '/V5 developerMode true' again to confirm.");
        return;
    }

    developerModeEnableConfirmationPending = false;
    setDeveloperModeEnabled(true);
    Chat.message('&cDeveloper Mode enabled. Auto updates are disabled and WIP modules are unlocked.');
    sendClientCommand('ct load');
};

v5Command('developerMode true', () => setDeveloperMode(true));
v5Command('developerMode false', () => setDeveloperMode(false));

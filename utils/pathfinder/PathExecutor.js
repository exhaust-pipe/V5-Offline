import { ListenerList } from '../ListenerList';

const tickCallbacks = new ListenerList('PathExecutor tick');
const stepCallbacks = new ListenerList('PathExecutor step');
let executor = null;

export function startPathExecutor() {
    destroyPathExecutor();
    const run = {};
    const isCurrent = () => executor === run;
    run.tick = register('tick', () => tickCallbacks.dispatch(undefined, isCurrent));
    run.step = register('step', () => stepCallbacks.dispatch(undefined, isCurrent)).setFps(120);
    executor = run;
}

export function destroyPathExecutor() {
    const run = executor;
    if (!run) return;
    executor = null;
    run.tick.unregister();
    run.step.unregister();
}

export function onPathTick(callback) {
    return tickCallbacks.subscribe(callback);
}

export function onPathStep(callback) {
    return stepCallbacks.subscribe(callback);
}

export const PathExecutor = {
    execute: startPathExecutor,
    destroy: destroyPathExecutor,
    onTick: onPathTick,
    onStep: onPathStep,
};

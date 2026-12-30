import { chatPathfinder } from './Chat';
import { MCHand, Vec3d } from './Constants';
import { getEtherwarpBlockShape, isAtEtherwarpLanding, matchesEtherwarpLanding, setEtherwarpPathHandler } from './Etherwarp';
import { finiteNumber } from './Math';
import { ServerboundUseItemPacket } from './Packets';
import { ensureHeldSlot, findItemInHotbar } from './player/Inventory';
import { angleDifference, applyToPlayer, calculateGCD } from './player/RotationGCD';
import { getPing } from './player/ServerInfo';
import { ScheduleTask } from './ScheduleTask';
import { getCurrentMana } from './Utils';
import { v5Command } from './V5Commands';

const SEARCH_OPTIONS = {
    maxIterations: 100000,
    threadCount: 0,
    yawStep: 3.0,
    pitchStep: 2.0,
    newNodeCost: 100.0,
    heuristicWeight: 1.0,
    rayLength: 61.0,
    rewireEpsilon: 1e-9,
};

const PATH_COLORS = {
    pending: new RenderColor(0, 170, 255, 180),
    start: new RenderColor(80, 255, 140, 180),
    end: new RenderColor(255, 90, 90, 180),
};

const MINIMUM_MANA = 100;

const readPathPoints = (pathArr) => {
    if (!pathArr || typeof pathArr.length !== 'number') return [];

    const points = [];
    for (let i = 0; i + 2 < pathArr.length; i += 3) {
        points.push({
            x: finiteNumber(pathArr[i]),
            y: finiteNumber(pathArr[i + 1]),
            z: finiteNumber(pathArr[i + 2]),
        });
    }
    return points;
};

const readAngles = (angleArr) => {
    if (!angleArr || typeof angleArr.length !== 'number') return [];

    const angles = [];
    for (let i = 0; i + 1 < angleArr.length; i += 2) {
        angles.push({
            yaw: Number(angleArr[i]),
            pitch: Number(angleArr[i + 1]),
        });
    }
    return angles;
};

class EtherwarpPathHandler {
    constructor() {
        this.tickRegister = register('tick', () => this.evaluateHopArrival(this.executionToken)).unregister();
        this.renderRegister = register('renderWorld', () => this.render()).unregister();
        this.actionBarRegister = register('actionBar', (text) => {
            if (!this.executionActive || !ChatLib.removeFormatting(text).includes('NOT ENOUGH MANA')) return;
            this.finishFailure('Not enough mana to continue etherwarping.', !this.currentRun || this.currentRun.restoreSlot !== false);
        })
            .setCriteria('${text}')
            .unregister();
        this.resetState();
        setEtherwarpPathHandler(this);

        v5Command('etherwarp', (x, y, z) => this.test(x, y, z), ['greedyString']);

        register('worldUnload', () => this.handleWorldUnload());
    }

    syncRegisters() {
        const toggle = (handle, active) => {
            if (active && !handle.isRegistered()) handle.register();
            else if (!active && handle.isRegistered()) handle.unregister();
        };
        toggle(this.tickRegister, this.executionActive);
        toggle(this.actionBarRegister, this.executionActive);
        toggle(this.renderRegister, this.renderGeometry.length > 0);
    }

    resetState() {
        this.searchActive = false;
        this.executionActive = false;
        this.executionToken = 0;
        this.stateVersion = 0;
        this.pendingResult = null;
        this.originalSlot = -1;
        this.setPath([]);
        this.angles = [];
        this.currentGoal = null;
        this.currentRun = null;
        this.resetExecutionRuntime();
    }

    resetExecutionRuntime() {
        this.hopAim = null;
        this.hopHardDeadlineAt = 0;
        this.hopAwaiting = false;
        this.hopIndex = -1;
    }

    test(xArg, yArg, zArg) {
        const x = Math.floor(Number(xArg));
        const y = Math.floor(Number(yArg));
        const z = Math.floor(Number(zArg));
        if (![x, y, z].every(Number.isFinite)) {
            chatPathfinder('&cUsage: /v5 etherwarp <x> <y> <z>');
            return;
        }
        const goal = { x, y, z };

        this.findPath(goal, { silent: false });
    }

    resolveClosestGoal(goal, radius = 0) {
        const candidates = Array.isArray(goal) && (Array.isArray(goal[0]) || typeof goal[0] === 'object') ? goal : [goal];
        const sortOrigin = this.getPlayerSupportBlock() || { x: Player.getX(), y: Player.getY(), z: Player.getZ() };
        const closest = candidates.reduce((best, candidate) => {
            const values = Array.isArray(candidate) ? candidate : [candidate?.x, candidate?.y, candidate?.z];
            const [x, y, z] = values.map((value) => Math.floor(Number(value)));
            if (![x, y, z].every(Number.isFinite)) return best;

            let landing = { x, y, z };
            if (!PathManager.isValidEtherwarpLanding(x, y, z)) {
                const aboveIsSnow = World.getBlockAt(x, y + 1, z)?.type?.getRegistryName?.() === 'minecraft:snow';
                if (aboveIsSnow && PathManager.isValidEtherwarpLanding(x, y + 1, z)) {
                    landing.y++;
                } else {
                    const result = radius > 0 && PathManager.getEtherwarpLandingCandidates(x, y, z, radius, radius, sortOrigin.x, sortOrigin.y, sortOrigin.z);
                    if (!result?.goals || result.goals.length < 3) return best;
                    landing = { x: result.goals[0], y: result.goals[1], z: result.goals[2] };
                }
            }

            const center = PathManager.getEtherwarpLandingCenter(landing.x, landing.y, landing.z) || [landing.x + 0.5, landing.y + 1, landing.z + 0.5];
            const distance = Math.hypot(Player.getX() - center[0], Player.getY() - center[1], Player.getZ() - center[2]);
            return !best || distance < best.distance ? { goal: landing, distance } : best;
        }, null);
        return closest?.goal || null;
    }

    findPath(goal, options = {}) {
        goal = this.resolveClosestGoal(goal, Math.max(0, Math.floor(finiteNumber(options.goalRadius))));
        if (!goal || ![goal.x, goal.y, goal.z].every(Number.isFinite)) {
            chatPathfinder('&cInvalid etherwarp coordinates.');
            return false;
        }
        if (this.isAtNode(goal)) {
            this.cancel(options.restoreSlot !== false);
            if (typeof options.onSuccess === 'function') this.scheduleResult(options.onSuccess, goal, options);
            return true;
        }
        const slot = this.getEtherwarpSlot();
        if (slot < 0) {
            chatPathfinder('&cNo Aspect of the Void/End found in your hotbar.');
            return false;
        }

        const directAim = options.directAim;
        const aim = directAim && directAim(goal);
        if (directAim && !aim) return false;
        this.cancel(false);

        this.setPath([]);
        this.angles = [];
        this.currentGoal = goal;
        this.currentRun = {
            directAim,
            silent: options.silent === true,
            autoExecute: options.autoExecute !== false,
            restoreSlot: options.restoreSlot !== false,
            keepSneak: options.keepSneak === true,
            rotationSpeed: Math.max(0, finiteNumber(options.rotationSpeed)),
            clickDelay: Math.max(0, finiteNumber(options.clickDelay, 0)),
            deadline: options.deadline ?? Infinity,
            onReady: typeof options.onReady === 'function' ? options.onReady : null,
            onClick: typeof options.onClick === 'function' ? options.onClick : null,
            onSuccess: typeof options.onSuccess === 'function' ? options.onSuccess : null,
            onFail: typeof options.onFail === 'function' ? options.onFail : null,
            retryCount: 0,
            maxRetries: options.maxRetries || 5,
        };
        this.originalSlot = Player.getHeldItemIndex();
        this.resetExecutionRuntime();

        if (aim) {
            this.setPath([goal]);
            this.angles = [aim];
            return this.beginExecution();
        }
        if (this.startSearch(this.currentGoal, false)) {
            return true;
        }

        if (!this.currentRun) return false;
        const reason = PathManager.getLastError() || 'Unknown error';
        return this.retryPath('Etherpath failed to start: ' + reason);
    }

    cancel(restoreSlot = true) {
        this.searchActive = false;
        PathManager.cancelSearch();
        PathManager.clear();

        this.stopExecution(restoreSlot);
        this.setPath([]);
        this.angles = [];
        this.currentGoal = null;
        this.currentRun = null;
    }

    isPathing() {
        return this.searchActive || this.executionActive;
    }

    getPlayerSupportBlock() {
        const player = Player.getPlayer();
        const world = World.getWorld();
        if (!player || !world) return null;

        const x = Math.floor(player.getX());
        const z = Math.floor(player.getZ());
        const baseY = Math.floor(player.getY() - 0.001);
        const candidates = [baseY, baseY - 1, baseY - 2, baseY - 3, baseY + 1];

        for (const y of candidates) {
            if (PathManager.isValidEtherwarpLanding(x, y, z)) {
                return { x, y, z };
            }
        }

        return null;
    }

    getEyeHeight() {
        return Number(PathManager.getCurrentEtherwarpEyeHeight());
    }

    isNodeValid(node) {
        if (!node) return false;
        return [node.x, node.y, node.z].every(Number.isFinite);
    }

    getPingDelayTicks() {
        const pingMs = getPing() || 0;
        return Math.ceil(pingMs / 50) + 2;
    }

    isExecutionContextValid(token) {
        return this.executionActive && this.executionToken === token && this.currentRun !== null;
    }

    isExpectedTeleport(details) {
        return this.executionActive && this.path.some((node) => matchesEtherwarpLanding(node, details));
    }

    isAtNode(node) {
        return this.isNodeValid(node) && isAtEtherwarpLanding(node);
    }

    validatePathData() {
        if (!Array.isArray(this.path) || !Array.isArray(this.angles)) return false;
        if (this.angles.length < this.path.length) return false;

        for (let i = 0; i < this.path.length; i++) {
            if (!this.isNodeValid(this.path[i])) return false;
            const angle = this.angles[i];
            if (!angle || !Number.isFinite(angle.yaw) || !Number.isFinite(angle.pitch)) return false;
        }

        return true;
    }

    setPath(path) {
        this.path = path;
        this.renderGeometry = path.map((point, index) => {
            const shape = getEtherwarpBlockShape(point);
            const shapeBoxes = shape?.toAabbs?.();
            const boxes = [];
            const bounds = shape?.bounds?.();

            for (let i = 0; i < (shapeBoxes?.size?.() || 0); i++) boxes.push(shapeBoxes.get(i).move(point.x, point.y, point.z));

            return {
                boxes,
                position: new Vec3d(point.x, point.y, point.z),
                center: bounds
                    ? new Vec3d(point.x + (bounds.minX + bounds.maxX) / 2, point.y + (bounds.minY + bounds.maxY) / 2, point.z + (bounds.minZ + bounds.maxZ) / 2)
                    : new Vec3d(point.x + 0.5, point.y + 0.5, point.z + 0.5),
                color: index === 0 ? PATH_COLORS.start : index === path.length - 1 ? PATH_COLORS.end : PATH_COLORS.pending,
            };
        });
        if (this.renderRegister) this.syncRegisters();
    }

    startSearch(goal, isRetry = false) {
        const slot = this.getEtherwarpSlot();
        if (slot < 0) {
            this.finishFailure('No Aspect of the Void/End found in your hotbar.', !this.currentRun || this.currentRun.restoreSlot !== false);
            return false;
        }

        this.setPath([]);
        this.angles = [];
        this.preparePlayer(slot);

        const version = this.stateVersion;
        const started = PathManager.findEtherwarpPath(
            goal.x,
            goal.y,
            goal.z,
            SEARCH_OPTIONS.maxIterations,
            SEARCH_OPTIONS.threadCount,
            SEARCH_OPTIONS.yawStep,
            SEARCH_OPTIONS.pitchStep,
            SEARCH_OPTIONS.newNodeCost,
            SEARCH_OPTIONS.heuristicWeight,
            SEARCH_OPTIONS.rayLength,
            SEARCH_OPTIONS.rewireEpsilon,
            this.getEyeHeight(),
            () => this.handleSearchComplete(version)
        );

        if (!started) {
            this.searchActive = false;
            return false;
        }

        this.searchActive = true;
        const retryRun = this.currentRun;
        const retryText = isRetry && retryRun ? ` &7(retry ${retryRun.retryCount}/${retryRun.maxRetries})` : '';
        this.messagePathfinder('&7Searching etherpath from your eye origin to &c' + goal.x + ', ' + goal.y + ', ' + goal.z + retryText);
        return true;
    }

    clearAttemptForRetry() {
        this.searchActive = false;
        PathManager.cancelSearch();
        PathManager.clear();
        this.setPath([]);
        this.angles = [];
        this.stopExecution(false, true);
    }

    retryPath(reason) {
        const run = this.currentRun;
        const goal = this.currentGoal ? { ...this.currentGoal } : null;
        if (!run || !goal) {
            this.finishFailure(reason, !run || run.restoreSlot !== false);
            return false;
        }

        if (run.retryCount >= run.maxRetries) {
            const retries = run.retryCount;
            const suffix = retries === 1 ? 'retry' : 'retries';
            this.finishFailure(`${reason} after ${retries} ${suffix}.`, run.restoreSlot !== false);
            return false;
        }

        run.retryCount++;
        this.messagePathfinder(`&6Etherpath retry &e(${run.retryCount}/${run.maxRetries})&6: ${reason}`);
        this.clearAttemptForRetry();

        if (this.startSearch(goal, true)) return true;
        if (!this.currentRun) return false;
        const retryReason = PathManager.getLastError() || 'Unknown error';
        return this.retryPath('Etherpath failed to start: ' + retryReason);
    }

    scheduleSlot(slot) {
        if (Player.getHeldItemIndex() === slot) return;
        const version = this.stateVersion;
        ScheduleTask(() => {
            if (version === this.stateVersion && Player.getPlayer()) ensureHeldSlot(slot);
        });
    }

    preparePlayer(slot) {
        this.stateVersion++;
        Client.stopMovement();
        if (!this.currentRun.keepSneak || !Client.isKeyDown('shift')) Client.setKey('shift', true);
        this.scheduleSlot(slot);
    }

    handleSearchComplete(version) {
        // Native completion may already be queued on the client when a replacement search starts.
        if (!this.searchActive || version !== this.stateVersion) return;

        this.searchActive = false;

        if (!PathManager.hasEtherwarpPath()) {
            const reason = PathManager.getLastError() || 'No etherpath found';
            this.setPath([]);
            this.angles = [];
            this.retryPath(reason);
            return;
        }

        this.setPath(readPathPoints(PathManager.getEtherwarpPathArray()));
        this.angles = readAngles(PathManager.getEtherwarpAnglesArray());
        const timeMs = Number(PathManager.getEtherwarpLastTimeMs());
        const nodeCount = this.path.length;

        if (!this.validatePathData()) {
            this.finishFailure('Etherpath returned malformed path data.', !this.currentRun || this.currentRun.restoreSlot !== false);
            return;
        }

        this.messagePathfinder('&aEtherpath ready: &f' + nodeCount + ' nodes' + (Number.isFinite(timeMs) && timeMs >= 0 ? ' in ' + timeMs + 'ms' : ''));
        if (this.currentRun && typeof this.currentRun.onReady === 'function') {
            this.currentRun.onReady(this.path.slice(), this.angles.slice());
        }

        if (version !== this.stateVersion || !this.currentRun || !this.currentRun.autoExecute) return;

        if (nodeCount <= 0) {
            if (this.currentGoal && this.isAtNode(this.currentGoal)) {
                this.messagePathfinder('&7Already at the destination.');
                this.finishSuccess();
                return;
            }
            this.retryPath('Etherpath returned no hops and destination was not reached.');
            return;
        }

        this.beginExecution();
    }

    beginExecution() {
        if (!this.validatePathData()) {
            this.finishFailure('Etherpath returned malformed hop data.', !this.currentRun || this.currentRun.restoreSlot !== false);
            return false;
        }

        const slot = this.getEtherwarpSlot();
        if (slot < 0) {
            this.finishFailure('No Aspect of the Void/End found in your hotbar.', !this.currentRun || this.currentRun.restoreSlot !== false);
            return false;
        }

        this.executionActive = true;
        this.syncRegisters();
        this.executionToken++;
        this.resetExecutionRuntime();

        this.preparePlayer(slot);
        const token = this.executionToken;
        this.resetHopClick();
        ScheduleTask(2, () => this.executePath(token));

        this.messagePathfinder('&7Executing etherpath...');
        return true;
    }

    executePath(token) {
        if (!this.isExecutionContextValid(token)) return;
        if (!World.isLoaded()) {
            this.finishFailure('World unloaded during etherwarp.', false);
            return;
        }
        if (!this.ensureEtherwarpHeld(token)) return;

        this.executeHop(token, 0);
    }

    resetHopClick() {
        this.hopAim = null;
        const run = this.currentRun;
        run.clickAt = run.rotationSpeed ? null : Date.now() + run.clickDelay;
    }

    updateHopAim(angles) {
        const now = Date.now();
        const run = this.currentRun;
        const yaw = Player.getYaw();
        const pitch = Player.getPitch();
        const deltaYaw = angleDifference(angles.yaw, yaw);
        const deltaPitch = angles.pitch - pitch;
        const distance = Math.hypot(deltaYaw, deltaPitch);
        const precision = Math.max(0.1, calculateGCD() / Math.SQRT2);
        if (distance <= precision) {
            this.hopAim = null;
            run.clickAt ??= now + run.clickDelay;
            return;
        }

        run.clickAt = null;
        const aim = (this.hopAim ??= { lastAt: now });
        aim.angles = angles;
        const elapsed = Math.min(50, now - aim.lastAt) / 1000;
        const step = run.rotationSpeed * Math.min(1, Math.sqrt(distance / 30)) * elapsed;
        // Accumulate time until at least one mouse step is possible, even at high frame rates.
        if (step < precision) return;
        aim.lastAt = now;
        const ratio = Math.min(1, step / distance);
        applyToPlayer(yaw + deltaYaw * ratio, pitch + deltaPitch * ratio);
    }

    executeHop(token, index) {
        if (!this.isExecutionContextValid(token)) return;
        if (!World.isLoaded()) {
            this.finishFailure('World unloaded during etherwarp.', false);
            return;
        }
        const run = this.currentRun;
        if (Date.now() >= run.deadline) {
            this.finishFailure('Etherwarp timed out before clicking.', run.restoreSlot);
            return;
        }

        const mana = getCurrentMana();
        if (mana !== null && mana < MINIMUM_MANA) {
            this.finishFailure('Not enough mana to continue etherwarping.', run.restoreSlot);
            return;
        }

        // A short hop can change angle substantially while the player slows down.
        const angles = run.directAim ? run.directAim(this.path[index]) : this.angles[index];
        if (!angles || !Number.isFinite(angles.yaw) || !Number.isFinite(angles.pitch)) {
            this.finishFailure('Etherpath execution encountered invalid hop angles.', run.restoreSlot);
            return;
        }
        if (!this.ensureEtherwarpHeld(token, () => this.executeHop(token, index))) return;
        if (run.rotationSpeed) this.updateHopAim(angles);
        if (run.clickAt === null || Date.now() < run.clickAt) {
            ScheduleTask(1, () => this.executeHop(token, index));
            return;
        }

        if (!run.rotationSpeed) applyToPlayer(angles.yaw, angles.pitch);
        this.resetHopClick();
        this.sendEtherwarpClick();
        run.onClick?.();
        if (index >= this.path.length - 1) {
            this.startAwaitingHop(token, index);
            return;
        }
        ScheduleTask(1, () => this.executeHop(token, index + 1));
    }

    startAwaitingHop(token, index) {
        const now = Date.now();
        const estimatedTickDelay = this.getPingDelayTicks();
        const estimatedTickDelayMs = estimatedTickDelay * 50;

        this.hopIndex = index;
        this.hopAwaiting = true;
        this.hopHardDeadlineAt = Math.max(now + 1500, now + estimatedTickDelayMs + 1000);

        this.evaluateHopArrival(token);
    }

    evaluateHopArrival(token) {
        if (!this.isExecutionContextValid(token)) return;
        if (!this.hopAwaiting) return;

        const node = this.path[this.hopIndex];
        if (!this.isNodeValid(node)) {
            this.finishFailure('Etherpath execution encountered malformed hop data.', !this.currentRun || this.currentRun.restoreSlot !== false);
            return;
        }

        if (this.isAtNode(node)) {
            this.hopAwaiting = false;
            this.messagePathfinder('&aEtherpath complete.');
            this.finishSuccess();
            return;
        }

        if (Date.now() >= this.hopHardDeadlineAt) {
            if (this.currentRun.directAim) return this.finishFailure('Direct etherwarp timed out.', this.currentRun.restoreSlot);
            this.retryPath(`Etherpath hop ${this.hopIndex + 1} arrival timeout.`);
        }
    }

    sendEtherwarpClick() {
        const yaw = Player.getYaw();
        const pitch = Player.getPitch();
        Client.sendSequencedPacket((sequence) => new ServerboundUseItemPacket(MCHand.MAIN_HAND, sequence, yaw, pitch));
    }

    stopExecution(restoreSlot = true, preserveOriginalSlot = false) {
        const keepSneak = this.currentRun?.keepSneak;
        const hasPreparedState = this.executionActive || this.originalSlot !== -1;
        const currentOriginalSlot = this.originalSlot;
        const slotToRestore = restoreSlot && currentOriginalSlot >= 0 && currentOriginalSlot <= 8 ? currentOriginalSlot : -1;
        this.stateVersion++;
        this.pendingResult = null;

        this.executionToken++;
        this.executionActive = false;
        this.syncRegisters();
        this.hopAwaiting = false;
        this.resetExecutionRuntime();
        this.originalSlot = preserveOriginalSlot ? currentOriginalSlot : -1;
        if (!hasPreparedState) return;

        if (!keepSneak) Client.setKey('shift', false);
        Client.stopMovement();
        if (slotToRestore !== -1 && Player.getPlayer()) ensureHeldSlot(slotToRestore);
    }

    getEtherwarpSlot() {
        const aotv = findItemInHotbar('Aspect of the Void');
        if (aotv !== -1) return aotv;
        return findItemInHotbar('Aspect of the End');
    }

    ensureEtherwarpHeld(token, resumeTask) {
        const continuation = typeof resumeTask === 'function' ? resumeTask : () => this.executePath(token);
        const slot = this.getEtherwarpSlot();
        if (slot < 0) {
            this.finishFailure('Lost Aspect of the Void/End during etherpath execution.', !this.currentRun || this.currentRun.restoreSlot !== false);
            return false;
        }

        if (Player.getHeldItemIndex() === slot) return true;

        this.scheduleSlot(slot);
        this.resetHopClick();
        ScheduleTask(1, continuation);
        return false;
    }

    render() {
        if (!World.isLoaded()) return;
        if (this.hopAim) this.updateHopAim(this.hopAim.angles);
        if (!this.renderGeometry.length) return;

        const groups = new Map();
        for (const geometry of this.renderGeometry) {
            if (!groups.has(geometry.color)) groups.set(geometry.color, { boxes: [], positions: [] });
            const group = groups.get(geometry.color);
            if (geometry.boxes.length) group.boxes.push(...geometry.boxes);
            else group.positions.push(geometry.position);
        }
        groups.forEach(({ boxes, positions }, color) => {
            if (boxes.length) Render3D.drawBoxes(boxes, color, 3, false);
            if (positions.length) Render3D.drawStyledBoxes(positions, color, color, 3, false);
        });
        Render3D.drawLines(
            this.renderGeometry.map((geometry) => geometry.center),
            PATH_COLORS.pending,
            3,
            false
        );
    }

    handleWorldUnload() {
        this.cancel(false);
    }

    hasPendingResult(callback) {
        return !!callback && this.pendingResult === callback;
    }

    scheduleResult(callback, value, receiver) {
        const version = this.stateVersion;
        this.pendingResult = callback;
        ScheduleTask(() => {
            if (version !== this.stateVersion || this.pendingResult !== callback) return;
            this.pendingResult = null;
            callback.call(receiver, value);
        });
    }

    finishSuccess() {
        const currentGoal = this.currentGoal ? { ...this.currentGoal } : null;
        const run = this.currentRun;
        const onSuccess = run && typeof run.onSuccess === 'function' ? run.onSuccess : null;
        const restoreSlot = !run || run.restoreSlot !== false;

        PathManager.clear();
        this.searchActive = false;
        this.setPath([]);
        this.angles = [];
        this.currentGoal = null;
        this.stopExecution(restoreSlot);
        this.currentRun = null;

        if (typeof onSuccess !== 'function') return;
        this.scheduleResult(onSuccess, currentGoal);
    }

    finishFailure(reason, restoreSlot = true) {
        const failureReason = reason || 'Unknown etherwarp failure';
        const run = this.currentRun;
        const onFail = run && typeof run.onFail === 'function' ? run.onFail : null;
        const silent = !!(run && run.silent === true);

        PathManager.cancelSearch();
        PathManager.clear();
        this.searchActive = false;
        this.setPath([]);
        this.angles = [];
        this.currentGoal = null;
        this.stopExecution(restoreSlot);
        this.currentRun = null;
        if (!silent) {
            chatPathfinder('&c' + failureReason);
        }

        if (typeof onFail !== 'function') return;
        this.scheduleResult(onFail, failureReason);
    }

    messagePathfinder(message) {
        const run = this.currentRun;
        if (run && run.silent === true) return;
        chatPathfinder(message);
    }
}

export const FastEtherwarp = new EtherwarpPathHandler();

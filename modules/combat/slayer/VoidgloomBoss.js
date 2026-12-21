import { ClipContext } from '../../../utils/Constants';
import { angleToPlayer } from '../../../utils/Math';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { Aote } from '../../../utils/pathfinder/PathWalker/PathAote';
import { ensureHeldSlot } from '../../../utils/player/Inventory';
import { Rotations } from '../../../utils/player/Rotations';
import { Raytrace } from '../../../utils/Raytrace';
import { GenericSlayerBoss } from '../../../utils/slayer/GenericSlayerBoss';
import { MeleeMovement } from '../../../utils/slayer/SlayerMovement';
import { findAbilitySlot, pauseMelee } from '../../../utils/slayer/VoidgloomItems';
import { CombatBot } from '../CombatBot';
import { LaserMovement } from './LaserMovement';
import { VoidgloomGear } from './VoidgloomGear';
import { VoidgloomLasers } from './VoidgloomLasers';
import { VoidgloomMovement } from './VoidgloomMovement';
import { isSeraphLabel, VoidgloomTracker } from './VoidgloomTracker';

const LASER_ATTACK_WINDOW_MS = 2000;
const PATH_RETRY_MS = 750;

function bowAim(boss, offset) {
    const player = Player.getPlayer();
    const world = World.getWorld();
    const eye = player.getEyePosition();
    const visible = (point) => {
        const hit = world.clip(new ClipContext(eye, point, ClipContext.Block.COLLIDER, ClipContext.Fluid.NONE, player));
        return String(hit.getType()) === 'MISS';
    };

    // The Seraph can sink into the floor, so measure the offset from the lowest exposed point.
    const head = boss.getEyePosition();
    let low = boss.getBoundingBox().getBottomCenter();
    let high = low;
    if (!visible(low)) {
        if (!visible(head)) return null;
        high = head;
        while (high.y() - low.y() > 0.01) {
            const mid = low.lerp(high, 0.5);
            if (visible(mid)) high = mid;
            else low = mid;
        }
    }
    if (!offset) return high;
    const aim = high.add(0, Math.min(offset, head.y() - high.y()), 0);
    return visible(aim) ? aim : high;
}

function setSneak(pressed) {
    // With toggle sneak, another press flips the state and releasing the key alone does nothing.
    if (pressed && Client.isKeyDown('shift')) return;
    Client.setKey('shift', pressed);
    if (!pressed && Client.isKeyDown('shift')) Client.getMinecraft().options.keyShift.setDown(true);
}

export class VoidgloomBoss extends GenericSlayerBoss {
    constructor(config) {
        super({ ...config, bossLabelCheck: (text) => isSeraphLabel(text, config.tierName) });
        this.controlsWeapon = true;
        this.mechanic = null;
        this.combatOptions.tickTarget = (target) => this.fightTarget(target);
        this.combatOptions.onPathFailure = () => (this.retryPathAt = Date.now() + PATH_RETRY_MS);
        this.gear = new VoidgloomGear(config);
        if (config.shortbow) {
            this.bowMovement = new MeleeMovement({ ...config, movementRange: { low: 3, high: 6 } }, (point) => this.isMeleeStepSafe(point));
        }
    }

    start(origin) {
        super.start(origin);
        this.status = 'Finding your Seraph';
        this.tracker = new VoidgloomTracker(this.config.tierName);
        this.lasers = null;
        this.movement = new VoidgloomMovement(this.config, this.gear);
        this.gear.summonAttemptRound = 0;
        this.bowStalledRound = 0;
        this.bowProgressAt = 0;
        this.retryPathAt = 0;
        this.nextRecoveryAt = 0;
        this.recoverUntil = 0;
    }

    readVitals(text) {
        this.gear.readVitals(text);
    }

    isMeleeStepSafe(point) {
        if (!super.isMeleeStepSafe(point)) return false;
        return !this.config.sneak || !this.target || this.movement.canSeeWhileSneaking(this.target.toMC(), point);
    }

    pause() {
        this.retryPathAt = 0;
        this.gear.pending = null;
        this.setMechanic(null);
        setSneak(false);
        Client.setKey('sprint', false);
        super.pause();
    }

    stop() {
        super.stop();
        this.tracker = null;
        this.lasers = null;
        this.movement = null;
    }

    setMechanic(name) {
        if (this.mechanic === name) return;
        if (name === 'RADIATION') pauseMelee();
        if (this.mechanic === 'HITSHIELD') {
            this.bowProgressAt = 0;
            this.bowMovement.reset();
        }
        this.movement?.stop();
        if (name && name !== 'HITSHIELD') setSneak(false);
        this.laserMovement = name === 'RADIATION' ? new LaserMovement(this.config.clickDelay) : null;
        this.mechanic = name;
        CombatBot.setState(name || 'IDLE');
    }

    fightTarget(target) {
        const position = CombatBot.getTargetPosition(target);
        const now = Date.now();
        const boss = target && target.toMC();
        const previousHits = this.tracker?.hits;
        if (position && this.tracker) this.tracker.update(boss, position, now);
        // A confirmed beacon remains urgent even if the boss briefly falls out of the target list.
        const glyph = this.tracker && (position ? this.tracker.glyph : this.tracker.activeGlyph(now));
        if (!this.tracker || this.tracker.ownerMismatch || (!position && !glyph)) {
            this.retryPathAt = 0;
            this.gear.pending = null;
            if (this.tracker && this.tracker.ownerMismatch) {
                this.target = null;
                CombatBot.setTarget(null);
            }
            this.setMechanic(null);
            setSneak(false);
            this.status = 'Finding your Seraph';
            ensureHeldSlot(this.config.combatSlot);
            return true;
        }
        if (position && (!this.lasers || !this.lasers.boss.is(boss))) this.lasers = new VoidgloomLasers(boss);
        const jump = position && this.lasers.update(position, this.tracker.foreign, now);
        const startedAt = this.lasers?.startedAt ?? null;
        const { hits } = this.tracker;
        if (hits !== previousHits) this.bowProgressAt = 0;
        if (glyph) {
            this.gear.pending = null;
            this.setMechanic('YANG_GLYPH');
            this.status = 'Yang Glyph ' + ((glyph.deadline - now) / 1000).toFixed(1) + 's';
            this.movement.touchGlyph(glyph, now, startedAt !== null);
            return true;
        }
        const radiation = startedAt !== null && now - startedAt >= LASER_ATTACK_WINDOW_MS;
        const distance = CombatBot.getDistanceToPlayer(position);
        const head = this.tracker.gazeTarget(now);
        if (radiation || head) {
            this.setMechanic(radiation ? 'RADIATION' : 'NUKEKUBI');
            this.status = radiation ? 'Radiation' : '';
            if (head) {
                this.status += (radiation ? ' + ' : '') + 'Nukekubi (' + this.tracker.heads.size + ')';
                Rotations.lookAtVector(head, { ...this.config.bossRotation, precision: 1 });
            } else CombatBot.trackTarget();
            if (radiation) this.laserMovement.move(position, this.lasers, jump, now);
            else this.movement.keepDistance(position, distance.distanceFlat, 2.5);
            return this.defend(now, distance.distance);
        }

        const health = this.gear.healthRatio(now);
        if (this.config.healing && health < 0.3 && now >= this.nextRecoveryAt) {
            this.recoverUntil = now + 900;
            this.nextRecoveryAt = now + 4000;
        }
        if (now < this.recoverUntil && health < 0.5) {
            this.setMechanic('RECOVERY');
            this.status = 'Recovering health';
            CombatBot.trackTarget();
            this.movement.keepDistance(position, distance.distanceFlat, 5);
            return this.defend(now, distance.distance);
        }

        if (distance.distance <= 12 && !Pathfinder.isPathing() && this.gear.summon(now, this.tracker)) {
            this.setMechanic('SUMMON');
            if (Client.isKeyDown('shift')) setSneak(false);
            this.status = 'Summoning souls';
            Client.stopMovement();
            CombatBot.trackTarget();
            return true;
        }

        if (hits && this.config.shortbow && this.tryBow(target, position, distance, now)) return true;

        this.setMechanic(null);
        this.status = hits ? 'Hitshield ' + hits + ' (melee)' : 'Seraph melee';
        if (Pathfinder.isPathing()) {
            setSneak(false);
            this.gear.pending = null;
            return Aote.originalSlot === -1 && !ensureHeldSlot(this.config.combatSlot);
        }
        if (this.gear.support(now, distance.distance, this.tracker)) {
            setSneak(this.config.sneak);
            Client.stopMovement();
            CombatBot.trackTarget();
            return true;
        }
        if (!ensureHeldSlot(this.config.combatSlot)) {
            setSneak(this.config.sneak);
            return true;
        }
        if (this.movement.stepOffPane(position)) {
            setSneak(false);
            CombatBot.trackTarget();
            CombatBot.tryAttack(distance.distance);
            return true;
        }

        const detour = CombatBot.needsDetour(position, distance);
        const needsPath = detour || CombatBot.needsPath(distance);
        const crouchBlocked = this.config.sneak && !detour && !this.movement.canSeeWhileSneaking(boss);
        if (!detour && distance.distanceFlat <= CombatBot.attackRange + 1) {
            const box = boss.getBoundingBox();
            const checkBody = needsPath || crouchBlocked || !World.getWorld().noBlockCollision(boss, box);
            if (checkBody && this.attackExposed(target, box, position, distance)) return true;
        }
        // Starting a path stands us up, which can restore eye contact and immediately cancel the path.
        if (crouchBlocked && distance.distance <= CombatBot.attackRange + 0.35) {
            const moving = this.movement.stepIntoView(boss);
            setSneak(moving);
            CombatBot.trackTarget();
            if (moving || Player.isSneaking()) return true;
        }
        if (needsPath) {
            setSneak(false);
            if (now >= this.retryPathAt) return false;
            CombatBot.trackTarget();
            this.movement.approachAfterPathFailure(position);
            return true;
        }
        this.retryPathAt = 0;
        const spacing = this.meleeMovement && this.meleeMovement.observe(target, distance.distance);
        setSneak(this.config.sneak && !crouchBlocked && (spacing || !this.movement.shouldStepDown(boss, distance.distanceFlat)));
        CombatBot.engage(position, distance);
        return true;
    }

    attackExposed(target, box, position, distance) {
        const player = Player.getPlayer();
        const reach = Math.min(CombatBot.attackRange + 0.5, player.entityInteractionRange());
        const hit = Raytrace.isLookingAtEntity(target, reach, true);
        const crouched = this.config.sneak && this.movement.meleeAim(box, reach, true);
        if (hit) {
            setSneak(this.config.sneak && (Player.isSneaking() || !!crouched));
            CombatBot.engage(position, { ...distance, distance: Math.sqrt(box.distanceToSqr(player.getEyePosition())) });
            return true;
        }
        const aim = crouched || this.movement.meleeAim(box, reach, false);
        if (!aim) return false;
        setSneak(!!crouched);
        Client.stopMovement();
        Rotations.lookAtVector(aim, { ...this.config.bossRotation, precision: 0.25 });
        return true;
    }

    defend(now, distance) {
        if (!this.gear.support(now, distance, this.tracker, true)) ensureHeldSlot(this.config.combatSlot);
        return true;
    }

    tryBow(target, position, distance, now) {
        if (this.mechanic === 'HITSHIELD' && this.movement.waitingForWarp(now)) {
            if (this.config.sneak) setSneak(true);
            return true;
        }
        const { hits, shieldRound } = this.tracker;
        if (this.bowStalledRound === shieldRound || distance.distance > 16) return false;
        const boss = target.toMC();
        const visible = this.config.sneak ? this.movement.canSeeWhileSneaking(boss) : CombatBot.canSeeTarget(target);
        if (!visible) return false;
        const bow = findAbilitySlot('Terminator', 'Juju Shortbow');
        if (bow < 0) return false;
        this.setMechanic('HITSHIELD');
        this.status = 'Hitshield ' + hits + ' (bow)';
        const { distanceFlat } = distance;
        if (distanceFlat < this.bowMovement.startDistance && this.movement.retreat(position, now)) {
            setSneak(this.config.sneak);
            this.bowProgressAt = 0;
            return true;
        }
        const aim = bowAim(boss, this.config.bowAimOffset);
        if (!aim) return false;
        Rotations.lookAtVector(aim, { ...this.config.bossRotation, precision: 0.25 });
        const backingUp = this.bowMovement.observe(target, distanceFlat) || this.movement.paneExit;
        const steppingDown = backingUp && this.movement.stepOffPane(position, boss);
        setSneak(this.config.sneak && !steppingDown);
        if (!steppingDown && !this.bowMovement.move(target, position, { distance: distanceFlat, distanceFlat })) Client.stopMovement();
        if (this.gear.support(now, distance.distance, this.tracker)) {
            this.bowProgressAt = 0;
            return true;
        }
        pauseMelee();
        if (!ensureHeldSlot(bow)) {
            this.bowProgressAt = 0;
            CombatBot.nextAttackAt = Math.max(CombatBot.nextAttackAt, now + this.config.clickDelay());
            return true;
        }
        if (now < CombatBot.nextAttackAt) return true;
        // A ledge can keep a sneaking player in close range for the entire shield.
        if (!this.bowProgressAt || (this.bowProgressDistance < this.bowMovement.startDistance && distanceFlat >= this.bowProgressDistance + 0.5)) {
            this.bowProgressAt = now;
            this.bowProgressDistance = distanceFlat;
        }
        if (now - this.bowProgressAt > 2000) {
            this.bowStalledRound = shieldRound;
            return false;
        }
        if (angleToPlayer(aim).distance < 4 && Raytrace.isLookingAtEntity(target, 17, true)) {
            CombatBot.clickMouse(now, 100);
            CombatBot.nextAttackAt = Math.max(CombatBot.nextAttackAt, now + this.config.clickDelay());
        }
        return true;
    }
}

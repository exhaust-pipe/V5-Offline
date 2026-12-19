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
        this.gear = new VoidgloomGear(config);
        if (config.shortbow) {
            this.bowMovement = new MeleeMovement({ ...config, movementRange: { low: 3, high: 6 } }, (point) => this.isMeleeStepSafe(point));
        }
    }

    start(origin) {
        super.start(origin);
        this.status = 'Finding your Seraph';
        this.tracker = new VoidgloomTracker(this.config.tierName);
        this.lasers = new VoidgloomLasers();
        this.movement = new VoidgloomMovement(this.config, this.gear);
        this.gear.summonAttemptRound = 0;
        this.bowStalledRound = 0;
        this.bowProgressAt = 0;
        this.nextRecoveryAt = 0;
        this.recoverUntil = 0;
    }

    readVitals(text) {
        this.gear.readVitals(text);
    }

    pause() {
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
        if (this.mechanic === 'HITSHIELD') {
            this.bowProgressAt = 0;
            this.bowMovement.reset();
        }
        this.movement?.stop();
        if (name) setSneak(false);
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
        const jump = position && this.lasers.update(boss, position, this.tracker.foreign, now);
        const { mountedAt } = this.lasers;
        const { hits } = this.tracker;
        if (hits !== previousHits) this.bowProgressAt = 0;
        if (glyph) {
            this.gear.pending = null;
            this.setMechanic('YANG_GLYPH');
            this.status = 'Yang Glyph ' + ((glyph.deadline - now) / 1000).toFixed(1) + 's';
            this.movement.touchGlyph(glyph, now, mountedAt !== null);
            return true;
        }
        const radiation = mountedAt !== null && now - mountedAt >= LASER_ATTACK_WINDOW_MS;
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
        const pathing = Pathfinder.isPathing();
        setSneak(this.config.sneak && !pathing && !this.movement.shouldStepDown(boss, distance.distanceFlat));
        if (pathing) {
            this.gear.pending = null;
            if (Aote.originalSlot !== -1) return false;
        } else if (this.gear.support(now, distance.distance, this.tracker)) {
            Client.stopMovement();
            CombatBot.trackTarget();
            return true;
        }
        // Once the melee slot is ready Combat Bot can resume its ordinary pathing and attacks.
        return !ensureHeldSlot(this.config.combatSlot);
    }

    defend(now, distance) {
        if (!this.gear.support(now, distance, this.tracker, true)) ensureHeldSlot(this.config.combatSlot);
        return true;
    }

    tryBow(target, position, distance, now) {
        if (this.movement.waitingForWarp(now)) return true;
        const { hits, shieldRound } = this.tracker;
        if (this.bowStalledRound === shieldRound || distance.distance > 16 || !CombatBot.canSeeTarget(target)) return false;
        const bow = findAbilitySlot('Terminator', 'Juju Shortbow');
        if (bow < 0) return false;
        this.setMechanic('HITSHIELD');
        this.status = 'Hitshield ' + hits + ' (bow)';
        const { distanceFlat } = distance;
        const close = distanceFlat < this.bowMovement.startDistance;
        if (close) {
            this.bowProgressAt = 0;
            if (this.movement.retreat(position, now)) return true;
        }
        const aim = target.toMC().getBoundingBox().getBottomCenter();
        Rotations.lookAtVector(aim, { ...this.config.bossRotation, precision: 1 });
        if (!this.bowMovement.move(target, position, { distance: distanceFlat, distanceFlat })) Client.stopMovement();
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
        if (!close && !this.bowProgressAt) this.bowProgressAt = now;
        if (this.bowProgressAt && now - this.bowProgressAt > 2000) {
            this.bowStalledRound = shieldRound;
            return false;
        }
        if (angleToPlayer(aim).distance < 4 && Raytrace.isLookingAtEntity(target, 17)) {
            CombatBot.clickMouse(now, 100);
            CombatBot.nextAttackAt = Math.max(CombatBot.nextAttackAt, now + this.config.clickDelay());
        }
        return true;
    }
}

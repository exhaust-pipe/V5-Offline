import { ensureHeldSlot } from '../../../utils/player/Actions';
import { angleToPlayer } from '../../../utils/Math';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { Rotations } from '../../../utils/player/Rotations';
import { Raytrace } from '../../../utils/Raytrace';
import { GenericSlayerBoss } from '../../../utils/slayer/GenericSlayerBoss';
import { isLineClear, setSneak } from '../../../utils/slayer/SlayerTerrain';
import { MeleeMovement } from '../../../utils/slayer/SlayerMovement';
import { findAbilitySlot, pauseMelee } from '../../../utils/slayer/SlayerItems';
import { CombatBot } from '../CombatBot';
import { glyphWalkGoal } from './GlyphApproach';
import { LaserMovement, protectLaserLanding } from './LaserMovement';
import { VoidgloomGear, VoidgloomSummons } from './VoidgloomGear';
import { VoidgloomLasers } from './VoidgloomLasers';
import { VoidgloomMovement } from './VoidgloomMovement';
import { isSeraphLabel, seraphLabelDistanceSq, VoidgloomTracker } from './VoidgloomTracker';

const LASER_ATTACK_WINDOW_MS = 2000;

function touchingGlyph({ x, y, z }) {
    // Include the adjacent standing position when the portal makes the top unsafe.
    return Player.getPlayer()
        .getBoundingBox()
        .inflate(0.25)
        .intersects(x, y, z, x + 1, y + 1, z + 1);
}

function bowAim(boss, offset, terrain, sneak) {
    const eye = terrain.eye(sneak);
    const box = boss.getBoundingBox();
    const visible = (point) => isLineClear(eye, box.clip(eye, point).orElse(point));

    // The Seraph can sink into the floor, so measure the offset from the lowest exposed point.
    let low = box.getBottomCenter();
    let high = low;
    if (!visible(low)) {
        const hit = terrain.hit(boss, 17, eye);
        if (!hit) return null;
        high = hit.aim || boss.getEyePosition();
        low = high.add(0, box.minY - high.y(), 0);
        if (visible(low)) high = low;
        while (high.y() - low.y() > 0.01) {
            const mid = low.lerp(high, 0.5);
            if (visible(mid)) high = mid;
            else low = mid;
        }
    }
    if (!offset) return high;
    const aim = high.add(0, Math.min(offset, box.maxY - 0.01 - high.y()), 0);
    return visible(aim) ? aim : high;
}

export class VoidgloomBoss extends GenericSlayerBoss {
    constructor(config) {
        super({
            ...config,
            gearClass: VoidgloomGear,
            bossLabelCheck: (text) => isSeraphLabel(text, config.tierName),
            bossLabelDistanceSq: seraphLabelDistanceSq,
        });
        this.mechanic = null;
        this.combatOptions.alignBeforeMoving = (target) => {
            const pending = this.glyphReturn;
            this.glyphReturn = null;
            return !!pending && pending.boss === target.toMC() && Date.now() < pending.until;
        };
        if (config.shortbow) {
            this.bowMovement = new MeleeMovement(
                { ...config, movementRange: { low: 3, high: 6 } },
                (point) => this.isMeleeStepSafe(point) && this.canShootFrom(point)
            );
        }
    }

    start(origin) {
        super.start(origin);
        this.status = 'Finding your Seraph';
        this.tracker = new VoidgloomTracker(this.config.tierName, this.config.summons ? new VoidgloomSummons() : null);
        this.lasers = null;
        this.lastGround = null;
        this.movement = new VoidgloomMovement(this.config, this.gear);
        this.bowStalledRound = 0;
        this.bowProgressAt = 0;
        this.nextRecoveryAt = 0;
        this.recoverUntil = 0;
    }

    pause() {
        this.glyphReturn = null;
        this.lastGround = null;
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
        this.glyphReturn = null;
        this.aim = null;
        if (name === 'RADIATION' || name === 'YANG_GLYPH') pauseMelee();
        if (this.mechanic === 'HITSHIELD') {
            this.bowProgressAt = 0;
            this.bowMovement.reset();
        }
        this.terrain.reset();
        this.meleeMovement?.reset();
        this.movement?.stop();
        if (name && name !== 'HITSHIELD') setSneak(false);
        if (name === 'RADIATION') this.laserMovement ??= new LaserMovement(this.config.clickDelay);
        else if (name !== 'YANG_GLYPH') this.laserMovement = null;
        this.mechanic = name;
        CombatBot.setState(name || 'IDLE');
    }

    fightTarget(target) {
        const player = Player.getPlayer();
        if (!player) return true;
        if (player.onGround()) this.lastGround = { x: player.getX(), y: player.getY(), z: player.getZ() };
        const handled = this.handleMechanics(target);
        if (!this.lastGround) return handled;
        // A glyph can take over a laser jump or disappear halfway through a running jump.
        const laserGlyph = this.mechanic === 'YANG_GLYPH' && this.lasers?.startedAt != null;
        if (this.mechanic === 'RADIATION' || laserGlyph) this.lastGround.guard = true;
        if (this.lastGround.guard) protectLaserLanding(player, this.lastGround, this.laserMovement?.takeoff?.canJumpInPlace);
        return handled;
    }

    handleMechanics(target) {
        const position = CombatBot.getTargetPosition(target);
        const now = Date.now();
        const boss = target && target.toMC();
        const previousHits = this.tracker?.hits;
        const previousGlyph = this.mechanic === 'YANG_GLYPH' && this.tracker?.glyph;
        if (previousGlyph && touchingGlyph(previousGlyph)) previousGlyph.touchedAt = now;
        if (position && this.tracker) this.tracker.update(boss, position, now);
        // A confirmed beacon remains urgent even if the boss briefly falls out of the target list.
        const beacon = this.tracker && (position ? this.tracker.glyph : this.tracker.activeGlyph(now));
        const glyph = glyphWalkGoal(beacon);
        if (!this.tracker || this.tracker.ownerMismatch || (!position && !glyph)) {
            this.glyphReturn = null;
            this.terrain.reset();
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
            beacon.boss ??= boss;
            this.gear.pending = null;
            this.tracker.focus = null;
            this.setMechanic('YANG_GLYPH');
            this.status = 'Yang Glyph ' + ((glyph.deadline - now) / 1000).toFixed(1) + 's';
            const lasers = startedAt !== null ? this.lasers : null;
            if (glyph === beacon && this.movement.tryGlyphWarp(glyph, now, lasers, jump)) return true;
            const dodging = this.laserMovement?.takeoff && !Player.getPlayer().onGround();
            if (position && lasers && lasers.shouldDodgeForGlyph(glyph, now, jump || dodging, this.movement.approach)) {
                this.status += ' (dodging)';
                this.laserMovement ??= new LaserMovement(this.config.clickDelay);
                ensureHeldSlot(this.config.combatSlot);
                CombatBot.trackTarget();
                this.laserMovement.move(position, lasers, jump, now);
            } else this.movement.walkToGlyph(glyph, now);
            return true;
        }
        const radiation = startedAt !== null && now - startedAt >= LASER_ATTACK_WINDOW_MS;
        const distance = CombatBot.getDistanceToPlayer(position);
        const health = this.gear.healthRatio(now);
        const head = this.tracker.gazeTarget(now, health, startedAt !== null, radiation, this.config.adaptiveHeads);
        if (radiation || head) {
            this.setMechanic(radiation ? 'RADIATION' : 'NUKEKUBI');
            this.status = radiation ? 'Radiation' : '';
            if (head) {
                this.status += (radiation ? ' + ' : '') + 'Nukekubi (' + this.tracker.heads.size + ')';
                Rotations.lookAtVector(head, { ...this.config.bossRotation, precision: 1 });
            } else CombatBot.trackTarget();
            if (radiation) this.laserMovement.move(position, this.lasers, jump, now);
            else this.terrain.keepDistance(position, distance.distanceFlat, 2.5);
            return this.defend(now, distance.distance);
        }

        if (this.config.healing && health < 0.3 && now >= this.nextRecoveryAt) {
            this.recoverUntil = now + 900;
            this.nextRecoveryAt = now + 4000;
        }
        if (now < this.recoverUntil && health < 0.5) {
            this.setMechanic('RECOVERY');
            this.status = 'Recovering health';
            CombatBot.trackTarget();
            this.terrain.keepDistance(position, distance.distanceFlat, 5);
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
        if (previousGlyph && !beacon && previousGlyph.boss === boss && now - previousGlyph.touchedAt <= 250) {
            this.glyphReturn = { boss, until: now + 1000 };
        }
        this.status = hits ? 'Hitshield ' + hits + ' (melee)' : 'Seraph melee';
        const handled = this.fightMelee(target, position, distance, now);
        if (CombatBot.state === 'FIGHTING') this.glyphReturn = null;
        // The portal detour can take over as soon as the path is available, before the first turn.
        return handled || Pathfinder.isAligning();
    }

    canShootFrom(point) {
        if (!this.target) return false;
        const eye = this.terrain.eye(this.config.sneak, point);
        const boss = this.target.toMC();
        return isLineClear(eye, boss.getBoundingBox().getBottomCenter()) || !!this.terrain.hit(boss, 17, eye);
    }

    tryBow(target, position, distance, now) {
        if (this.mechanic === 'HITSHIELD' && this.movement.waitingForWarp(now)) {
            if (this.config.sneak) setSneak(true);
            return true;
        }
        const { hits, shieldRound } = this.tracker;
        if (this.bowStalledRound === shieldRound || distance.distance > 16) return false;
        const boss = target.toMC();
        const bow = findAbilitySlot('Terminator', 'Juju Shortbow');
        if (bow < 0) return false;
        const aim = bowAim(boss, this.config.bowAimOffset, this.terrain, this.config.sneak);
        if (!aim) return false;
        this.setMechanic('HITSHIELD');
        this.status = 'Hitshield ' + hits + ' (bow)';
        const { distanceFlat } = distance;
        if (distanceFlat < this.bowMovement.startDistance && this.movement.retreat(position, now)) {
            setSneak(this.config.sneak);
            this.bowProgressAt = 0;
            return true;
        }
        Rotations.lookAtVector(aim, { ...this.config.bossRotation, precision: 0.25 });
        const backingUp = this.bowMovement.observe(target, distanceFlat) || this.terrain.paneExit;
        const steppingDown = backingUp && this.terrain.stepOffPane(position, (point) => this.canShootFrom(point));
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

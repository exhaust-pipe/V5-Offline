import { bazaarUtil } from '../../../utils/BazaarUtil';
import { chat } from '../../../utils/Chat';
import Pathfinder from '../../../utils/pathfinder/PathFinder';
import { expectGui } from '../../../utils/player/ExpectedActions';
import { clickTradeSlot } from '../../../utils/player/TradeSync';
import { clickItem, closeInventory, findFirstItem } from '../../../utils/player/Inventory';
import { Rotations } from '../../../utils/player/Rotations';
import { guardWorldCallback, ScheduleTask } from '../../../utils/ScheduleTask';
import { readVisitors } from '../../../utils/TabListUtils';
import { isLoadedEntity } from '../../../utils/Utils';
import { farmingDelays } from '../FarmingDelays';
import { rewarpSettings } from './RewarpSettings';

const STATES = {
    SEEKING: 'Seeking visitor',
    PATHING: 'Pathing',
    OPENING: 'Opening offer',
    OFFER: 'Checking offer',
    BUYING: 'Buying items',
    ADVANCING: 'Next visitor',
};
const INTERACT_DISTANCE = 3;
const OPEN_TIMEOUT_MS = 1000;
const VISITOR_TIMEOUT_MS = 15_000;
const VISITOR_BLACKLIST = ['Vinyl Collector', 'Gold Forger', 'Rhys'];
const cleanText = (value) => ChatLib.removeFormatting(String(value ?? '')).trim();

function parseRequiredItems(lore) {
    const lines = (lore || []).map(cleanText);
    const start = lines.indexOf('Items Required:');
    if (start < 0) return [];

    const end = lines.indexOf('Rewards:', start + 1);
    return lines
        .slice(start + 1, end < 0 ? undefined : end)
        .map((text) => {
            const match = text.match(/^(.*?)\s+x([\d,]+)$/);
            return { name: match ? match[1].trim() : text, count: match ? Number(match[2].replace(/,/g, '')) : 1 };
        })
        .filter((item) => item.name && Number.isFinite(item.count) && item.count > 0);
}

class VisitorMacro {
    start() {
        this.running = true;
        this.visitors = readVisitors();
        if (!this.visitors.length) {
            chat('&eNo visitors found.');
            this.running = false;
            return false;
        }

        chat(`&aFound ${this.visitors.length} visitors.`);
        this.visitorIndex = 0;
        this.firstSeek = true;
        this.declineCurrentVisitor = false;
        this.visitorStartedAt = Date.now();
        this.transition(STATES.SEEKING);
        return true;
    }

    stop() {
        this.running = false;
        bazaarUtil.cancel();
        if (Pathfinder.isPathing()) Pathfinder.resetPath();
        Rotations.stop();
        Client.stopMovement();
    }

    tick() {
        if (!this.running) return true;
        if (Date.now() - this.visitorStartedAt >= VISITOR_TIMEOUT_MS && this.state !== STATES.ADVANCING) return this.skipVisitor();
        if (this.state === STATES.OPENING) {
            if (Client.isInGui()) {
                this.transition(STATES.OFFER);
            } else if (Date.now() >= this.nextActionAt) {
                this.retry(STATES.SEEKING);
            }
            return;
        }
        if (Date.now() < this.nextActionAt) return;

        switch (this.state) {
            case STATES.SEEKING:
                return this.seekVisitor();
            case STATES.OFFER:
                return this.checkOffer();
            case STATES.ADVANCING:
                return this.advanceToNextVisitor();
        }
    }

    advanceToNextVisitor() {
        closeInventory();
        this.visitorIndex++;
        this.visitors.push(...readVisitors().filter((visitor) => !this.visitors.includes(visitor)));
        this.firstSeek = true;
        this.declineCurrentVisitor = false;
        this.visitorStartedAt = Date.now();
        if (this.visitorIndex >= this.visitors.length) {
            chat('&aAll stored visitors completed.');
            return this.stop();
        }
        this.transition(STATES.SEEKING);
    }

    seekVisitor() {
        const target = this.visitors[this.visitorIndex];
        if (!target) return this.stop();

        const entity = this.findVisitor(target);
        if (!entity) return;

        const distance = entity.distanceTo(Player.getX(), Player.getY(), Player.getZ());
        if (distance > 15) return;
        if (distance > INTERACT_DISTANCE) return this.pathTo(entity);
        if (Rotations.active) return;

        const aimPoint = Rotations.getAimPoint(entity);
        if (!aimPoint || !Rotations.lookAtVector(aimPoint)) return this.retry(STATES.SEEKING);

        this.transition(STATES.OPENING, OPEN_TIMEOUT_MS);
        const clickVisitor = this.guardStep(() => {
            if (Client.isInGui()) return false;
            if (!isLoadedEntity(entity) || entity.distanceTo(Player.getX(), Player.getY(), Player.getZ()) > INTERACT_DISTANCE) {
                this.retry(STATES.SEEKING);
                return false;
            }
            expectGui(
                (title) => cleanText(title).toLowerCase() === target.toLowerCase(),
                () => this.running && this.visitors[this.visitorIndex] === target
            );
            Client.leftClick();
            return true;
        });
        Rotations.onComplete(() => {
            if (!clickVisitor() || !this.firstSeek) return;
            this.firstSeek = false;
            ScheduleTask(farmingDelays.ticks('visitorDoubleClick'), clickVisitor);
        });
    }

    guardStep(callback) {
        const step = this.step;
        return guardWorldCallback((...args) => {
            if (this.running && this.step === step) return callback(...args);
        });
    }

    transition(state, delay = 0) {
        this.step = {};
        this.state = state;
        this.nextActionAt = Date.now() + delay;
    }

    retry(state) {
        this.transition(state, farmingDelays.random('visitorRetry'));
    }

    findVisitor(target) {
        const expected = cleanText(target).toLowerCase();
        return World.getAllEntities().find((entity) => {
            const name = cleanText(entity.getName?.()).toLowerCase();
            return name && (name.includes(expected) || expected.includes(name)) && isLoadedEntity(entity);
        });
    }

    pathTo(entity) {
        if (Pathfinder.isPathing()) return;

        this.transition(STATES.PATHING);
        Pathfinder.resetPath();
        Pathfinder.findPath(
            [[Math.floor(entity.getX()), Math.floor(entity.getY()) - 1, Math.floor(entity.getZ())]],
            this.guardStep(() => this.retry(STATES.SEEKING))
        );
    }

    checkOffer() {
        if (!Client.isInGui()) return this.retry(STATES.SEEKING);

        if (this.declineCurrentVisitor) {
            if (!clickItem('Refuse Offer', false, 'LEFT')) return this.retry(STATES.SEEKING);
            return this.advanceVisitor();
        }

        const container = Player.getContainer();
        const offerSlot = findFirstItem(container, 'Accept Offer');
        if (offerSlot < 0) return;
        const lore = container.getStackInSlot(offerSlot).getLore() || [];
        if (lore.some((line) => cleanText(line).includes('Click to give!'))) {
            const spend = parseRequiredItems(lore).map((item) => item.name);
            if (!clickTradeSlot(offerSlot, { spend })) return;
            return this.advanceVisitor();
        }

        if (VISITOR_BLACKLIST.includes(this.visitors[this.visitorIndex])) {
            if (!clickItem('Refuse Offer', false, 'LEFT')) return this.retry(STATES.SEEKING);
            return this.advanceVisitor();
        }

        this.requiredItems = parseRequiredItems(lore);
        if (!this.requiredItems.length) return this.retry(STATES.SEEKING);
        const inventory = Player.getInventory();
        const requiredSlots = this.requiredItems.reduce((slots, item) => slots + Math.ceil(item.count / 64), 0);
        if (!inventory || inventory.getItems().filter((item) => !item).length < requiredSlots) return this.handlePurchaseFailure();
        this.buyNextItem();
    }

    buyNextItem() {
        const item = this.requiredItems.shift();
        if (!item) return this.transition(STATES.SEEKING);

        this.transition(STATES.BUYING);
        bazaarUtil.buy(
            item.name,
            item.count,
            rewarpSettings.maxVisitorPrice,
            this.guardStep((success) => {
                if (!success) return this.handlePurchaseFailure();
                this.buyNextItem();
            })
        );
    }

    handlePurchaseFailure() {
        if (rewarpSettings.declinePurchaseFailures) {
            this.declineCurrentVisitor = true;
            return this.retry(STATES.SEEKING);
        }
        this.advanceVisitor();
    }

    advanceVisitor() {
        this.transition(STATES.ADVANCING, farmingDelays.random('visitorNext'));
    }

    skipVisitor() {
        if (Pathfinder.isPathing()) Pathfinder.resetPath();
        Rotations.stop();
        Client.stopMovement();
        closeInventory();
        chat('&eVisitor timed out, skipping.');
        bazaarUtil.cancel();
        this.advanceVisitor();
    }
}

export const visitorMacro = new VisitorMacro();

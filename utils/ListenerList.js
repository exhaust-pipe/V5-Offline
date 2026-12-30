export class ListenerList {
    constructor(name) {
        this.name = name;
        this.entries = [];
    }

    subscribe(callback, priority = 0) {
        if (typeof callback !== 'function') return;
        const existing = this.entries.find((entry) => entry.callback === callback);
        if (existing) return existing.unsubscribe;

        const entry = { callback, priority };
        entry.unsubscribe = () => {
            if (!entry.callback) return;
            entry.callback = null;
            this.entries = this.entries.filter((item) => item !== entry);
        };
        // Keep ongoing dispatches on their original list, but let them see cancellations immediately.
        const entries = this.entries.slice();
        const index = entries.findIndex((item) => item.priority < priority);
        entries.splice(index < 0 ? entries.length : index, 0, entry);
        this.entries = entries;
        return entry.unsubscribe;
    }

    dispatch(event, isCurrent) {
        const entries = this.entries;
        for (let i = 0; i < entries.length; i++) {
            if (isCurrent && !isCurrent()) return;
            const callback = entries[i].callback;
            if (!callback) continue;
            try {
                if (event === undefined) callback();
                else callback(event);
            } catch (e) {
                console.error(`${this.name} listener: ${e}\n${e.stack}`);
            }
        }
    }
}

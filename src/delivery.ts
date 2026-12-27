import type { RequesterService } from './service.js';
import { publicError } from './errors.js';
import { log } from './logging.js';
export const BRIEF_URI = 'requester://brief/self';
export class AttentionPoller {
    private seen: number;
    private busy = false;
    private stopped = false;
    private timer: NodeJS.Timeout | undefined;
    private deferredLogged = false;
    constructor(private readonly service: RequesterService, private readonly publish: () => boolean | void | Promise<boolean | void>) {
        this.seen = service.attentionHighWatermark();
    }
    async tick(): Promise<void> {
        if (this.stopped || this.busy)
            return;
        this.busy = true;
        try {
            const high = this.service.attentionHighWatermark();
            if (high <= this.seen)
                return;
            const published = await this.publish();
            if (published !== false && !this.stopped) {
                this.seen = high;
                this.deferredLogged = false;
            }
        }
        catch (error) {
            // One diagnostic per consecutive failure streak; never log bodies or credentials.
            if (!this.deferredLogged) {
                log({ event: 'notification_deferred', code: publicError(error).code });
                this.deferredLogged = true;
            }
        }
        finally {
            this.busy = false;
        }
    }
    start(interval = 1000): void {
        if (this.stopped || this.timer)
            return;
        this.timer = setInterval(() => { void this.tick(); }, interval);
        this.timer.unref();
    }
    stop(): void { this.stopped = true; if (this.timer)
        clearInterval(this.timer); this.timer = undefined; }
}

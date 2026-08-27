import type { StepContext } from './steps'

/**
 * The time allowance one fed batch has, minted by the pipeline from its
 * constructor factory. Two deadlines, both absolute epoch milliseconds:
 *
 * - The **soft** deadline is the one steps see. When it passes the framework
 *   stops starting work: elements the budget cut off complete as `TIMEOUT`
 *   and in-flight steps are allowed to finish.
 * - The **hard** deadline is framework-internal: the batch stops waiting on
 *   still-running elements and settles.
 *
 * `unlimited()` is the neutral element, so there is no "no budget" state to
 * branch on: its signal never fires on its own and its `remainingMs` is
 * `Infinity`, which makes every checkpoint a no-op.
 */
export class BatchBudget {
    /**
     * Fires at the soft deadline or on `abort()`. The only deadline steps ever
     * see. A shadow-mode budget fires it on `abort()` alone.
     */
    readonly signal: AbortSignal

    /**
     * The budget as steps see it. Built once per budget, so passing it to a
     * step costs nothing per element.
     */
    readonly stepContext: StepContext

    private readonly controller = new AbortController()
    private readonly timer: ReturnType<typeof setTimeout> | null = null

    private constructor(
        /** Absolute epoch milliseconds, or `Infinity` when there is no soft deadline. */
        readonly softAt: number,
        /** Absolute epoch milliseconds, or `null` when there is no hard deadline. */
        readonly hardAt: number | null,
        /** When false the budget runs in shadow mode: checkpoints record metrics and change no result. */
        readonly enforce: boolean
    ) {
        this.signal = this.controller.signal
        this.stepContext = { signal: this.signal, remainingMs: () => this.remainingMs }
        // The signal is the enforcement mechanism, so a shadow-mode budget never
        // arms it: everything that reacts to the signal must keep working while
        // the checkpoints only record what they would have done.
        if (softAt !== Infinity && enforce) {
            this.timer = setTimeout(
                () => this.controller.abort('batch budget soft deadline'),
                Math.max(0, softAt - Date.now())
            )
            // A budget outlives its batch only until the deadline it was armed
            // for, so the timer must not hold the process open in the meantime.
            this.timer.unref?.()
        }
    }

    static deadlines(softAt: number, hardAt: number | null, opts?: { enforce?: boolean }): BatchBudget {
        return new BatchBudget(softAt, hardAt, opts?.enforce ?? true)
    }

    static unlimited(): BatchBudget {
        return new BatchBudget(Infinity, null, true)
    }

    /** Time left before the soft deadline; `Infinity` when unlimited, `0` once exhausted. */
    get remainingMs(): number {
        if (this.signal.aborted) {
            return 0
        }
        if (this.softAt === Infinity) {
            return Infinity
        }
        return Math.max(0, this.softAt - Date.now())
    }

    get exhausted(): boolean {
        return this.signal.aborted || (this.softAt !== Infinity && Date.now() >= this.softAt)
    }

    /**
     * Exhaust the budget now, whatever its deadlines say. Used when the work's
     * destination is gone, for example a dead worker stream.
     */
    abort(reason?: string): void {
        if (this.timer) {
            clearTimeout(this.timer)
        }
        this.controller.abort(reason ?? 'batch budget aborted')
    }
}

/**
 * Mints the budget for one fed batch from the feed context. A pipeline holds
 * exactly one, given at construction, so callers never thread budgets per call.
 */
export type BatchBudgetFactory<CFeed> = (batchContext: CFeed) => BatchBudget

/** The factory for pipelines with no time policy. */
export const unlimitedBudgetFactory: BatchBudgetFactory<unknown> = () => BatchBudget.unlimited()

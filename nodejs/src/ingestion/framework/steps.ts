import { PipelineResult } from './results'

/**
 * The time a step has left, handed to every step as its second argument. A
 * step that calls a dependency can derive a per-call deadline from
 * `remainingMs()` or pass `signal` straight through; a step that ignores it
 * keeps working exactly as before.
 */
export interface StepContext {
    /** Fires when the batch's soft deadline passes, or when the batch is aborted. */
    signal: AbortSignal
    /** Time to the soft deadline; `Infinity` when the batch has no deadline. */
    remainingMs(): number
}

/**
 * What a step sees when no batch budget applies: the beforeBatch and
 * afterBatch hooks, and pipelines driven directly rather than through a
 * batching pipeline. Its signal never fires.
 */
export const UNLIMITED_STEP_CONTEXT: StepContext = {
    signal: new AbortController().signal,
    remainingMs: () => Infinity,
}

/**
 * Asynchronous processing step that takes a value and returns a pipeline result.
 *
 * The pipeline always supplies the step context, but the parameter is optional
 * so a step that ignores time stays a one-argument function. A step that wants
 * the context declares it with a default, which keeps the parameter optional
 * and the value non-undefined inside the step:
 *
 * ```ts
 * async function slowStep(value: T, ctx: StepContext = UNLIMITED_STEP_CONTEXT) { ... }
 * ```
 *
 * @typeParam R - Union of redirect output names this step can produce.
 *   Defaults to `never` (no redirects). Steps that call `redirect()` specify
 *   the output constant (e.g. `ProcessingStep<T, U, OverflowOutput>`).
 */
export type ProcessingStep<T, U, R extends string = never> = (
    value: T,
    ctx?: StepContext
) => Promise<PipelineResult<U, R>>

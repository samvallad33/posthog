import type { PipelineResult } from '~/ingestion/framework/results'
import type { ProcessingStep, StepContext } from '~/ingestion/framework/steps'

export function wrapStep<T, U, R extends string = never>(
    step: ProcessingStep<T, U, R>,
    wrapper: (input: T, step: ProcessingStep<T, U, R>, ctx?: StepContext) => Promise<PipelineResult<U, R>>
): ProcessingStep<T, U, R> {
    const wrappedStep: ProcessingStep<T, U, R> = (input, ctx) => wrapper(input, step, ctx)
    Object.defineProperty(wrappedStep, 'name', { value: step.name })
    return wrappedStep
}

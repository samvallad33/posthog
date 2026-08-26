// Where a change's time goes on the way to production, as bars sharing one scale.

import { LemonCard, LemonSkeleton, Tooltip } from '@posthog/lemon-ui'

import type { DeliveryPipelineApi, DeliveryStageTimingApi } from '../generated/api.schemas'
import { DeliveryStageTimingStageEnumApi } from '../generated/api.schemas'
import { compactAgeLabel, compactCount } from '../lib/format'
import { ShareRow } from './ShareRow'

interface LegCopy {
    label: string
    sub: string
    tooltip: string
}

const LEG_COPY: Record<DeliveryStageTimingApi['stage'], LegCopy> = {
    [DeliveryStageTimingStageEnumApi.OpenToGate]: {
        label: 'Open to merge queue',
        sub: 'Review, changes, and waiting for a slot',
        tooltip:
            'From the PR opening to its first merge queue gate run starting. Nothing records when a PR joined the queue, so this is the earliest queue activity we can see and everything before it is folded in.',
    },
    [DeliveryStageTimingStageEnumApi.GateToMerge]: {
        label: 'In the merge queue',
        sub: 'Gate runs until the PR merges',
        tooltip: 'From the first gate run starting to the PR merging. Retried attempts are included.',
    },
    [DeliveryStageTimingStageEnumApi.MergeToLive]: {
        label: 'Merge to production',
        sub: 'Waiting for a deploy, then the deploy itself',
        tooltip: 'From the merge to the first production deploy started after it reporting success.',
    },
}

export function DeliveryPipeline({
    pipeline,
    loading = false,
}: {
    pipeline: DeliveryPipelineApi | null | undefined
    loading?: boolean
}): JSX.Element {
    if (!pipeline) {
        return (
            <LemonCard hoverEffect={false} className="flex h-full flex-col gap-3 p-3">
                {[0, 1, 2].map((row) => (
                    <LemonSkeleton key={row} className="h-8 w-full" active={loading} />
                ))}
            </LemonCard>
        )
    }
    const legs = pipeline.stages.filter((leg) => leg.median_seconds != null)
    if (legs.length === 0) {
        return (
            <LemonCard hoverEffect={false} className="flex h-full items-center p-4 text-xs text-secondary">
                {pipeline.merged_pr_count === 0
                    ? 'Nothing merged in the window.'
                    : 'No merged PR in the window has a measurable step yet.'}
            </LemonCard>
        )
    }
    // One scale across the legs, so a bar's length compares it against the slowest one. That
    // comparison is the reason to split them at all; the slowest takes the accent.
    const slowest = Math.max(...legs.map((leg) => leg.median_seconds ?? 0))
    return (
        <LemonCard hoverEffect={false} className="h-full p-2">
            {legs.map((leg) => {
                const copy = LEG_COPY[leg.stage]
                const median = leg.median_seconds ?? 0
                return (
                    <ShareRow
                        key={leg.stage}
                        fullWidthBar
                        label={<Tooltip title={copy.tooltip}>{copy.label}</Tooltip>}
                        sub={copy.sub}
                        share={slowest > 0 ? median / slowest : 0}
                        color={median === slowest ? 'var(--data-color-1)' : 'var(--muted)'}
                        value={compactAgeLabel(median)}
                        valueSub={
                            leg.p90_seconds != null
                                ? `p90 ${compactAgeLabel(leg.p90_seconds)} · ${compactCount(leg.pr_count)} PRs`
                                : `${compactCount(leg.pr_count)} PRs`
                        }
                    />
                )
            })}
        </LemonCard>
    )
}

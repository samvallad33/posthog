import type { Meta, StoryObj } from '@storybook/react'

import type { DeliveryPipelineApi } from '../generated/api.schemas'
import { DeliveryPipeline } from './DeliveryPipeline'

const FULL: DeliveryPipelineApi = {
    merged_pr_count: 52,
    stages: [
        { stage: 'open_to_gate', median_seconds: 16 * 3600 + 18 * 60, p90_seconds: 4 * 86400, pr_count: 39 },
        { stage: 'gate_to_merge', median_seconds: 30 * 60 + 42, p90_seconds: 3 * 3600 + 8 * 60, pr_count: 39 },
        { stage: 'merge_to_live', median_seconds: 29 * 60 + 42, p90_seconds: 79 * 60 + 24, pr_count: 48 },
    ],
    median_open_to_live_seconds: 17 * 3600 + 20 * 60,
    median_open_to_live_seconds_prev: 21 * 3600,
    open_to_live_pr_count: 48,
    production_environments: ['prod-eu', 'prod-us'],
    deploys_available: true,
}

const meta: Meta<typeof DeliveryPipeline> = {
    title: 'Scenes-App/Engineering Analytics/Delivery Pipeline',
    component: DeliveryPipeline,
    parameters: {
        layout: 'fullscreen',
        testOptions: { snapshotBrowsers: ['chromium'], viewport: { width: 900, height: 320 } },
    },
    decorators: [
        (Story) => (
            <div className="p-6">
                <Story />
            </div>
        ),
    ],
}
export default meta

type Story = StoryObj<typeof DeliveryPipeline>

export const AllStages: Story = { args: { pipeline: FULL } }

// Without the deployments source the deploy leg is absent, not zero.
export const WithoutDeploys: Story = {
    args: {
        pipeline: {
            ...FULL,
            stages: [
                FULL.stages[0],
                FULL.stages[1],
                { stage: 'merge_to_live', median_seconds: null, p90_seconds: null, pr_count: 0 },
            ],
            median_open_to_live_seconds: null,
            median_open_to_live_seconds_prev: null,
            open_to_live_pr_count: 0,
            production_environments: [],
            deploys_available: false,
        },
    },
}

export const NothingMerged: Story = {
    args: {
        pipeline: {
            ...FULL,
            merged_pr_count: 0,
            stages: FULL.stages.map((stage) => ({ ...stage, median_seconds: null, p90_seconds: null, pr_count: 0 })),
            median_open_to_live_seconds: null,
            median_open_to_live_seconds_prev: null,
            open_to_live_pr_count: 0,
        },
    },
}

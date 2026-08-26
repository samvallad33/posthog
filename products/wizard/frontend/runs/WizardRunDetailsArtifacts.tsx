import { IconExternal, IconGitBranch, IconGithub } from '@posthog/icons'
import { LemonSkeleton, Link } from '@posthog/lemon-ui'

import type { WizardRunApi, WizardRunArtifactApi } from '../generated/api.schemas'
import { formatArtifactSize } from '../wizardRunDisplay'

export function WizardRunDetailsArtifacts({
    run,
    artifacts,
    loading,
}: {
    run: WizardRunApi
    artifacts: WizardRunArtifactApi[]
    loading: boolean
}): JSX.Element {
    if (loading) {
        return <LemonSkeleton repeat={2} className="h-12 w-full" />
    }

    if (artifacts.length === 0) {
        return (
            <p className="m-0 text-sm text-muted">
                {run.status === 'created' || run.status === 'running'
                    ? 'Artifacts will appear here when the Wizard produces them.'
                    : 'This run did not produce any artifacts.'}
            </p>
        )
    }

    return (
        <div className="flex flex-col gap-2">
            {artifacts.map((artifact) =>
                artifact.artifact_type === 'pull_request' ? (
                    <Link
                        key={artifact.id}
                        to={artifact.url}
                        target="_blank"
                        targetBlankIcon={false}
                        className="flex items-center justify-between rounded border bg-fill-highlight-100 p-3 text-primary hover:text-primary"
                    >
                        <span className="flex items-center gap-2 font-semibold">
                            <IconGithub />
                            PR #{artifact.number}
                        </span>
                        <IconExternal />
                    </Link>
                ) : (
                    <div key={artifact.id} className="flex items-center justify-between rounded border p-3">
                        <span className="flex items-center gap-2 font-semibold">
                            <IconGitBranch /> Git diff
                        </span>
                        <span className="text-xs text-muted">{formatArtifactSize(artifact.size_bytes)}</span>
                    </div>
                )
            )}
        </div>
    )
}

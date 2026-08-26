import { IconGitBranch, IconGithub } from '@posthog/icons'
import { LemonTag, Link, Spinner } from '@posthog/lemon-ui'

import type { WizardRunApi, WizardRunArtifactApi } from '../generated/api.schemas'
import { formatArtifactSize } from '../wizardRunDisplay'

export function WizardRunArtifacts({
    run,
    artifacts,
    loading = false,
}: {
    run: WizardRunApi
    artifacts: WizardRunArtifactApi[]
    loading?: boolean
}): JSX.Element {
    if (loading) {
        return <Spinner />
    }

    const pullRequest = artifacts.find((artifact) => artifact.artifact_type === 'pull_request')
    const gitDiff = artifacts.find((artifact) => artifact.artifact_type === 'git_diff')

    if (pullRequest || gitDiff) {
        return (
            <div className="flex flex-col gap-1 text-xs">
                {pullRequest && (
                    <Link
                        to={pullRequest.url}
                        target="_blank"
                        targetBlankIcon={false}
                        className="flex items-center gap-1 font-medium w-fit"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <IconGithub />
                        PR #{pullRequest.number}
                    </Link>
                )}
                {gitDiff && (
                    <span className="flex items-center gap-1 text-muted">
                        <IconGitBranch />
                        Git diff · {formatArtifactSize(gitDiff.size_bytes)}
                    </span>
                )}
            </div>
        )
    }

    if (run.status === 'created' || run.status === 'running') {
        return (
            <LemonTag type="muted" size="small">
                Pending
            </LemonTag>
        )
    }

    return <span className="text-muted text-xs">{run.status === 'completed' ? 'No changes' : 'No artifact'}</span>
}

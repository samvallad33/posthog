import { WizardRunApi, WizardRunStageEnumApi } from './generated/api.schemas'
import { wizardRunErrorDetails } from './runs/wizardRunErrorCatalog'

export function wizardWorkspaceLabel(run: WizardRunApi): string {
    return run.workspace.type === 'git_repository' ? run.workspace.repository : run.workspace.project_name
}

export function wizardCommand(packageVersion: string, command: readonly string[]): string {
    return ['npx', `@posthog/wizard@${packageVersion}`, ...command].join(' ')
}

export function wizardRunIsActive(run: WizardRunApi): boolean {
    return run.status === 'created' || run.status === 'running'
}

export function formatArtifactSize(sizeBytes: number): string {
    if (sizeBytes < 1024) {
        return `${sizeBytes} B`
    }
    if (sizeBytes < 1024 * 1024) {
        return `${(sizeBytes / 1024).toFixed(1)} KB`
    }
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

export function wizardRunCurrentState(run: WizardRunApi): string {
    if (run.status === 'completed') {
        return 'Completed successfully'
    }
    if (run.status === 'failed') {
        return wizardRunErrorDetails(run.error_code, run.error_message).title
    }
    if (run.status === 'cancelled') {
        return 'Run canceled'
    }

    switch (run.stage) {
        case WizardRunStageEnumApi.Dispatching:
            return 'Starting the Wizard Worker'
        case WizardRunStageEnumApi.Provisioning:
            return 'Provisioning the Wizard Worker'
        case WizardRunStageEnumApi.PreparingWorkspace:
            return 'Preparing the repository'
        case WizardRunStageEnumApi.ExecutingWizard:
            return run.program.name.toLowerCase().endsWith('audit')
                ? `Running the ${run.program.name.toLowerCase()}`
                : `Running ${run.program.name.toLowerCase()}`
        case WizardRunStageEnumApi.CreatingArtifacts:
            return 'Creating run artifacts'
        default:
            return run.status === 'running' ? 'Running the Wizard' : 'Starting the Wizard run'
    }
}

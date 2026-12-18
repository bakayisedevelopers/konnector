import type { Integration, MessageTemplate, Workspace } from '../shared/types.ts';

export function isInternalMetaTestWorkspace(workspace: Workspace | null | undefined): boolean {
  return workspace?.isReviewWorkspace === true && workspace.environmentMode === 'test' && workspace.status === 'active';
}

/** A workspace flag is descriptive only. The integration must be the server-validated canonical record. */
export function isVerifiedInternalMetaIntegration(
  workspace: Workspace | null | undefined,
  integration: Integration | null | undefined,
): integration is Integration {
  const isPlatformManagedTest = integration?.id === 'internal_meta_test' && integration.internalTestAccount === true;
  const isEmbeddedSignupTest = integration?.onboardingMethod === 'embedded_signup' && integration.internalTestAccount === true && integration.mode === 'test';
  return Boolean(
    isInternalMetaTestWorkspace(workspace) &&
    (isPlatformManagedTest || isEmbeddedSignupTest) &&
    integration.workspaceId === workspace?.id &&
    integration.provider === 'whatsapp' &&
    integration.mode === 'test' &&
    integration.status === 'connected' &&
    integration.healthStatus === 'healthy' &&
    integration.hasStoredCredentials === true &&
    integration.internalTestAccount === true &&
    integration.assetValidationStatus === 'verified' &&
    typeof integration.wabaId === 'string' && integration.wabaId.length > 0 &&
    typeof integration.phoneNumberId === 'string' && integration.phoneNumberId.length > 0
  );
}

export function selectWorkspaceWhatsAppIntegration(
  workspace: Workspace | null | undefined,
  integrations: Integration[],
): Integration | null {
  if (!workspace) return null;
  if (isInternalMetaTestWorkspace(workspace)) {
    return integrations.find((integration) => integration.id === 'internal_meta_test' && isVerifiedInternalMetaIntegration(workspace, integration))
      || integrations.find((integration) => isVerifiedInternalMetaIntegration(workspace, integration))
      || null;
  }
  return integrations.find((integration) =>
    integration.provider === 'whatsapp' &&
    integration.id !== 'internal_meta_test' &&
    integration.status === 'connected' &&
    Boolean(integration.wabaId),
  ) || null;
}

export function selectWorkspaceTemplates(
  workspace: Workspace | null | undefined,
  integrations: Integration[],
  templates: MessageTemplate[],
): { integration: Integration | null; templates: MessageTemplate[] } {
  const integration = selectWorkspaceWhatsAppIntegration(workspace, integrations);
  if (!workspace) return { integration: null, templates: [] };
  const isReviewWorkspace = isInternalMetaTestWorkspace(workspace);
  return {
    integration,
    templates: templates.filter((template) => template.source !== 'meta'
      ? !isReviewWorkspace || Boolean(integration)
      : Boolean(integration && template.wabaId === integration.wabaId)),
  };
}

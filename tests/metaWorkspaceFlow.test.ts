import { describe, expect, it } from 'vitest';
import {
  internalMetaConfigMatchesDocuments,
  internalMetaTestDocumentPaths,
  resolveInternalMetaWebhookTarget,
  resolveVerifiedInternalMetaBinding,
} from '../functions/src/metaInternalTest.js';
import { isVerifiedInternalMetaIntegration, selectWorkspaceTemplates, selectWorkspaceWhatsAppIntegration } from '../src/lib/internalMetaWorkspace.ts';
import type { Integration, MessageTemplate, Workspace } from '../src/shared/types.ts';

const config = {
  workspaceId: 'review_canonical123',
  integrationId: 'internal_meta_test',
  wabaId: '1234567890',
  phoneNumberId: '9876543210',
  connectionStatus: 'verified',
};
const workspace: Workspace = {
  id: 'review_canonical123',
  name: 'Canonical Review Workspace',
  slug: 'canonical-review',
  ownerId: 'admin_uid',
  currency: 'ZAR',
  environmentMode: 'test',
  status: 'active',
  isReviewWorkspace: true,
};
const integration: Integration = {
  id: 'internal_meta_test',
  workspaceId: 'review_canonical123',
  provider: 'whatsapp',
  label: 'Konnector Internal WhatsApp Test',
  onboardingMethod: 'manual',
  mode: 'test',
  status: 'connected',
  wabaId: '1234567890',
  phoneNumberId: '9876543210',
  hasStoredCredentials: true,
  healthStatus: 'healthy',
  internalTestAccount: true,
  assetValidationStatus: 'verified',
  createdBy: 'admin_uid',
};
const credentials = {
  wabaId: '1234567890',
  phoneNumberId: '9876543210',
  internalTestAccount: true,
  usesPlatformTestCredential: true,
};

describe('internal Meta workspace data flow', () => {
  it('uses the canonical workspace for the admin record, private credential, templates, messages and webhooks', () => {
    expect(internalMetaTestDocumentPaths(config.workspaceId, config.integrationId)).toEqual({
      config: 'meta_internal_test_configs/current',
      integration: 'workspaces/review_canonical123/integrations/internal_meta_test',
      privateCredentials: 'workspaces/review_canonical123/private_credentials/internal_meta_test',
      templates: 'workspaces/review_canonical123/templates',
      messages: 'workspaces/review_canonical123/messages',
      conversations: 'workspaces/review_canonical123/conversations',
      webhookEvents: 'workspaces/review_canonical123/meta_webhook_events',
    });
    expect(internalMetaConfigMatchesDocuments(config, integration, credentials)).toBe(true);
  });

  it('recognizes the connected integration and Meta templates only in the matching verified workspace', () => {
    expect(resolveVerifiedInternalMetaBinding(config, workspace, integration, credentials)).toMatchObject({
      connected: true,
      workspaceId: 'review_canonical123',
      integrationId: 'internal_meta_test',
      wabaId: '1234567890',
      phoneNumberId: '9876543210',
    });
    expect(isVerifiedInternalMetaIntegration(workspace, integration)).toBe(true);

    const otherReviewWorkspace = { ...workspace, id: 'ws_a7efae539f1c44', name: 'Testing' };
    expect(isVerifiedInternalMetaIntegration(otherReviewWorkspace, integration)).toBe(false);
    expect(resolveVerifiedInternalMetaBinding(config, otherReviewWorkspace, integration, credentials)).toMatchObject({
      connected: false,
      reason: 'workspace_mismatch',
    });

    const synchronizedTemplates: MessageTemplate[] = Array.from({ length: 5 }, (_, index) => ({
      id: `meta_${index}`,
      workspaceId: workspace.id,
      name: `approved_template_${index}`,
      category: 'UTILITY',
      language: 'en_US',
      bodyText: 'Verified by Meta',
      status: 'APPROVED',
      source: 'meta',
      wabaId: config.wabaId,
      providerApprovalStatus: 'APPROVED',
      createdBy: 'admin_uid',
    }));
    const selected = selectWorkspaceTemplates(workspace, [integration], synchronizedTemplates);
    expect(selected.integration).toEqual(integration);
    expect(selected.templates.map((template) => template.id)).toEqual(synchronizedTemplates.map((template) => template.id));
    expect(selectWorkspaceTemplates(otherReviewWorkspace, [integration], synchronizedTemplates)).toMatchObject({
      integration: null,
      templates: [],
    });
    expect(selectWorkspaceTemplates(workspace, [integration], [
      ...synchronizedTemplates,
      { ...synchronizedTemplates[0], id: 'from_another_waba', wabaId: 'different_waba' },
    ]).templates.map((template) => template.id)).not.toContain('from_another_waba');
  });

  it('does not treat an internal review flag or pending status as a verified connection', () => {
    const pending = { ...integration, status: 'pending_authorization' as const };
    expect(isVerifiedInternalMetaIntegration(workspace, pending)).toBe(false);
    expect(selectWorkspaceWhatsAppIntegration(workspace, [{ ...integration, internalTestAccount: false }])).toBeNull();
    expect(selectWorkspaceWhatsAppIntegration(workspace, [])).toBeNull();
    expect(selectWorkspaceWhatsAppIntegration({ ...workspace, isReviewWorkspace: false }, [integration])).toBeNull();
    expect(resolveVerifiedInternalMetaBinding(config, workspace, pending, credentials)).toMatchObject({
      connected: false,
      reason: 'integration_mismatch',
    });
    expect(resolveVerifiedInternalMetaBinding(config, workspace, integration, { ...credentials, phoneNumberId: 'wrong' })).toMatchObject({
      connected: false,
      reason: 'asset_mismatch',
    });
  });

  it('routes inbound messages and delivery statuses only to the verified canonical workspace and matching assets', () => {
    expect(resolveInternalMetaWebhookTarget(config, workspace, integration, credentials, {
      wabaId: '1234567890',
      phoneNumberId: '9876543210',
    })).toBe('review_canonical123');
    expect(resolveInternalMetaWebhookTarget(config, workspace, integration, credentials, {
      wabaId: 'different_waba',
      phoneNumberId: '9876543210',
    })).toBeNull();
    expect(resolveInternalMetaWebhookTarget(config, workspace, { ...integration, status: 'action_required' }, credentials, {
      wabaId: '1234567890',
      phoneNumberId: '9876543210',
    })).toBeNull();
  });
});

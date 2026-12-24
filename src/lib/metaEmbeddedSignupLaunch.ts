export const META_EMBEDDED_SIGNUP_VERSION = 'v4' as const;
export const META_EMBEDDED_SIGNUP_SESSION_INFO_VERSION = '3' as const;
export type MetaSignupConnectionMethod = 'standard_cloud_api' | 'whatsapp_business_app_coexistence';

export function createMetaEmbeddedSignupLoginOptions(
  configId: string,
  connectionMethod: MetaSignupConnectionMethod = 'standard_cloud_api',
) {
  if (!/^\d{5,32}$/.test(configId)) throw new Error('A valid Meta Embedded Signup configuration ID is required.');
  if (connectionMethod !== 'standard_cloud_api' && connectionMethod !== 'whatsapp_business_app_coexistence') {
    throw new Error('Choose a supported WhatsApp connection method.');
  }
  return {
    config_id: configId,
    response_type: 'code',
    override_default_response_type: true,
    extras: {
      setup: {},
      version: META_EMBEDDED_SIGNUP_VERSION,
      sessionInfoVersion: META_EMBEDDED_SIGNUP_SESSION_INFO_VERSION,
      ...(connectionMethod === 'whatsapp_business_app_coexistence'
        ? { featureType: 'whatsapp_business_app_onboarding' as const }
        : {}),
    },
  };
}

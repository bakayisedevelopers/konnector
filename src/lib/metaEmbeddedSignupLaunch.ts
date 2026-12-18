export const META_EMBEDDED_SIGNUP_VERSION = 'v4' as const;
export const META_EMBEDDED_SIGNUP_SESSION_INFO_VERSION = '3' as const;

export function createMetaEmbeddedSignupLoginOptions(configId: string) {
  if (!/^\d{5,32}$/.test(configId)) throw new Error('A valid Meta Embedded Signup configuration ID is required.');
  return {
    config_id: configId,
    response_type: 'code',
    override_default_response_type: true,
    extras: {
      setup: {},
      version: META_EMBEDDED_SIGNUP_VERSION,
      sessionInfoVersion: META_EMBEDDED_SIGNUP_SESSION_INFO_VERSION,
    },
  };
}

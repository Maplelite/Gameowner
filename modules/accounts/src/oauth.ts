// The OpenID Connect and OAuth client now lives in packages/auth-kit (H7a0) and comes
// through the SDK. This file keeps the module's old import path working.
export {
  appleSecret,
  authorizeUrl,
  exchangeCode,
  fetchProfile,
  OAuthError,
  pkce,
  profileOf,
  ProviderUnavailable,
  SigningKeys,
  verifyIdToken,
  type Claims,
  type Profile,
} from '@mmorpg/sdk';

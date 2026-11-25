// Tokens and TOTP now live in packages/auth-kit (H7a0) and come through the SDK. This file
// keeps the module's old import path working.
export {
  base32Decode,
  base32Encode,
  hashToken,
  newToken,
  newTotpSecret,
  totp,
  verifyTotp,
} from '@mmorpg/sdk';

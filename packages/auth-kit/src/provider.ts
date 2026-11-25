/**
 * What the OpenID Connect and OAuth code needs to know about a provider. modules/accounts
 * builds one from its settings; the hub builds one for each service it signs in with.
 */
export interface OidcProvider {
  /** Client ids whose ID tokens are accepted: the app's own first, then any others. */
  audiences: string[];
  clientId: string;
  kind: 'oidc' | 'oauth2';
  scopes: string;
  issuer: string;
  authorizeUrl: string;
  tokenUrl: string;
  jwksUrl: string;
  userinfoUrl: string;
  /** Dotted paths of the fields in a user page or ID token. */
  fields: { subject: string; email: string; emailVerified: string };
  /**
   * Apple: the client secret is a token made for each sign-in, signed with the key the
   * secret holds, under these ids.
   */
  apple?: { teamId: string; keyId: string };
}

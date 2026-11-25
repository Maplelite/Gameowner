/**
 * The type label comes first in everything that is signed, so a signature made for one kind of
 * document is never good for another, even by a key that may sign both.
 */
export const labels = {
  certificate: 'kc-cert-1',
  licence: 'kc-licence-1',
  command: 'kc-command-1',
  release: 'kc-release-1',
  revocations: 'kc-revocations-1',
  floor: 'kc-floor-1',
} as const;

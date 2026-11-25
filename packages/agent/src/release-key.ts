/**
 * The public half of the key that signs every release's checksum file (H5f, signed releases).
 * The private half is the `RELEASE_SIGNING_KEY` secret of the release workflows' `releases`
 * environment, made by the owner and never in the repository. Empty: no key yet, and releases are
 * checked against their checksum file only, as before. Once it is set, a release whose checksum
 * file has no good signature is refused.
 */
export const RELEASE_PUBLIC_KEY = '';

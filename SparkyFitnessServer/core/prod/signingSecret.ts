export function resolveRequiredSigningSecret(explicit?: string): string {
  const secret = (
    explicit ??
    process.env.SPARKY_FITNESS_SIGNING_SECRET ??
    process.env.BETTER_AUTH_SECRET ??
    process.env.JWT_SECRET ??
    ''
  ).trim();
  if (secret.length < 16) {
    throw new Error('A signing secret of at least 16 characters is required.');
  }
  return secret;
}

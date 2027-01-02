// Server-only beta admission policy. No personal addresses are committed.
const address = /^[a-z0-9][a-z0-9.!#$%&'*+/=?^_\`{|}~-]*@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/;

export function googleTestEmails(value: string | undefined): readonly string[] | null {
  if (!value || value.length > 8192) return null;
  const emails = value.split(",").map(entry => entry.trim().toLowerCase());
  if (emails.length > 20 || emails.some(email => email.length > 254 || !address.test(email))) return null;
  return [...new Set(emails)];
}

export function verifyGoogleIdentity(profile: {email?: unknown; email_verified?: unknown},
  allowed: readonly string[] | null) {
  if (profile.email_verified !== true || typeof profile.email !== "string" ||
      !address.test(profile.email.toLowerCase()) ||
      (allowed !== null && !allowed.includes(profile.email.toLowerCase())))
    throw Error("Google identity not eligible");
  return {emailVerified:true as const};
}

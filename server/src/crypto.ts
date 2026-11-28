// Random identifiers and secrets, and the hashes stored in their place.
//
// Device keys and recovery codes are long random values (256 and 100 bits),
// so a plain SHA-256 is enough at rest: there is nothing to guess from a
// hash, and a slow password hash would only spend the Worker's 10 ms of CPU.

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) {
    bin += String.fromCharCode(b);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomBytes(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return bytes;
}

/** A public id: 16 random bytes, 22 characters. */
export function newId(): string {
  return base64url(randomBytes(16));
}

/** A device key (the bearer token): 32 random bytes behind a prefix. */
export function newDeviceKey(): string {
  return "nak_" + base64url(randomBytes(32));
}

/** A recovery code: 20 Crockford base32 characters (100 bits) in fives of four. */
export function newRecoveryCode(): string {
  const bytes = randomBytes(20);
  let out = "";
  for (let i = 0; i < 20; i++) {
    if (i > 0 && i % 4 === 0) {
      out += "-";
    }
    out += CROCKFORD[bytes[i] & 31];
  }
  return out;
}

/**
 * A recovery code as typed: case, spaces and dashes do not matter, and the
 * letters people confuse with digits read as those digits. `null` when it
 * cannot be a code.
 */
export function normalizeRecoveryCode(raw: string): string | null {
  const s = String(raw)
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (s.length !== 20 || [...s].some((c) => !CROCKFORD.includes(c))) {
    return null;
  }
  return s;
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

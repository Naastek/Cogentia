import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

const keyLength = 64;
const scryptCost = 16_384;
const minScryptCost = 2 ** 14;
const maxScryptCost = 2 ** 20;

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('base64url');
  const key = scryptSync(password, salt, keyLength, { N: scryptCost }).toString('base64url');
  return `scrypt$${scryptCost}$${salt}$${key}`;
}

export function verifyPassword(password: string, passwordHash: string | null | undefined) {
  try {
    if (!passwordHash) {
      return false;
    }

    const [algorithm, cost, salt, storedKey] = passwordHash.split('$');
    const parsedCost = Number(cost);
    const validCost =
      Number.isFinite(parsedCost) &&
      Number.isInteger(parsedCost) &&
      parsedCost >= minScryptCost &&
      parsedCost <= maxScryptCost &&
      Number.isInteger(Math.log2(parsedCost));
    if (algorithm !== 'scrypt' || !validCost || !salt || !storedKey) {
      return false;
    }

    const storedKeyBuffer = Buffer.from(storedKey, 'base64url');
    if (storedKeyBuffer.length !== keyLength) {
      return false;
    }
    const derivedKey = scryptSync(password, salt, keyLength, { N: parsedCost });
    if (storedKeyBuffer.length !== derivedKey.length) {
      return false;
    }

    return timingSafeEqual(storedKeyBuffer, derivedKey);
  } catch {
    return false;
  }
}

// crypto.scrypt runs in the libuv pool rather than blocking HTTP's event loop.
function deriveKeyAsync(password: string, salt: string, cost: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, { N: cost }, (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPasswordAsync(password: string) {
  const salt = randomBytes(16).toString('base64url');
  const key = await deriveKeyAsync(password, salt, scryptCost);
  return `scrypt$${scryptCost}$${salt}$${key.toString('base64url')}`;
}

export async function verifyPasswordAsync(password: string, passwordHash: string | null | undefined): Promise<boolean> {
  try {
    if (!passwordHash) return false;
    const [algorithm, cost, salt, storedKey] = passwordHash.split('$');
    const parsedCost = Number(cost);
    if (algorithm !== 'scrypt' || !Number.isInteger(parsedCost) || parsedCost < minScryptCost
        || parsedCost > maxScryptCost || !Number.isInteger(Math.log2(parsedCost)) || !salt || !storedKey) return false;
    const storedKeyBuffer = Buffer.from(storedKey, 'base64url');
    if (storedKeyBuffer.length !== keyLength) return false;
    const derivedKey = await deriveKeyAsync(password, salt, parsedCost);
    return storedKeyBuffer.length === derivedKey.length && timingSafeEqual(storedKeyBuffer, derivedKey);
  } catch {
    return false;
  }
}

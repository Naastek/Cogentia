import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const keyLength = 64;
const scryptCost = 16_384;

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('base64url');
  const key = scryptSync(password, salt, keyLength, { N: scryptCost }).toString('base64url');
  return `scrypt$${scryptCost}$${salt}$${key}`;
}

export function verifyPassword(password: string, passwordHash: string | null | undefined) {
  if (!passwordHash) {
    return false;
  }

  const [algorithm, cost, salt, storedKey] = passwordHash.split('$');
  if (algorithm !== 'scrypt' || !cost || !salt || !storedKey) {
    return false;
  }

  const derivedKey = scryptSync(password, salt, keyLength, { N: Number(cost) });
  const storedKeyBuffer = Buffer.from(storedKey, 'base64url');
  if (storedKeyBuffer.length !== derivedKey.length) {
    return false;
  }

  return timingSafeEqual(storedKeyBuffer, derivedKey);
}

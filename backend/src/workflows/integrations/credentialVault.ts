import { createCipheriv, randomBytes } from 'node:crypto';

const algorithm = 'aes-256-gcm';
const keyVersion = 'v1';

export interface EncryptedCredentialEnvelope {
  version: typeof keyVersion;
  algorithm: typeof algorithm;
  iv: string;
  tag: string;
  ciphertext: string;
}

export function encryptCredentialPayload(
  fields: Record<string, string>,
  key: Uint8Array,
  connectorId: string
): { encryptedPayload: string; keyVersion: typeof keyVersion } {
  if (key.byteLength !== 32) {
    throw new Error('INTEGRATION_CREDENTIAL_KEY_INVALID');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv(algorithm, key, iv);
  cipher.setAAD(Buffer.from(`cogentia:${connectorId}:${keyVersion}`, 'utf8'));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(fields), 'utf8'),
    cipher.final()
  ]);
  const envelope: EncryptedCredentialEnvelope = {
    version: keyVersion,
    algorithm,
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    ciphertext: ciphertext.toString('base64url')
  };
  return {
    encryptedPayload: JSON.stringify(envelope),
    keyVersion
  };
}

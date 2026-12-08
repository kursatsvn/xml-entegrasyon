import crypto from 'crypto';

const PREFIX = 'enc:v1:';

function getDerivedKey(): Buffer | null {
  const raw =
    process.env.CREDENTIALS_ENCRYPTION_KEY ||
    process.env.SESSION_SECRET ||
    process.env.SUPABASE_SERVER_SECRET ||
    '';

  if (!raw || raw.trim().length < 8) {
    return null;
  }

  return crypto
    .createHash('sha256')
    .update(`sopyo-enterprise-api-secret-v1:${raw.trim()}`)
    .digest();
}

export function isEncryptedSecret(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/**
 * Pazaryeri API gizli anahtarını (api_secret) AES-256-GCM ile şifreler.
 * Zaten şifreliyse tekrar şifrelemez.
 */
export function encryptSecret(plainText: string | undefined | null): string {
  if (!plainText || typeof plainText !== 'string') return '';
  if (isEncryptedSecret(plainText)) return plainText;

  const key = getDerivedKey();
  if (!key) {
    return plainText;
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Şifreli (enc:v1:...) değeri çözer; düz metin legacy kayıtları geriye dönük uyumlu döndürür.
 */
export function decryptSecret(stored: string | undefined | null): string {
  if (!stored || typeof stored !== 'string') return '';
  if (!isEncryptedSecret(stored)) return stored;

  const key = getDerivedKey();
  if (!key) return stored;

  try {
    const rest = stored.slice(PREFIX.length);
    const parts = rest.split(':');
    if (parts.length !== 3) return stored;

    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    // Farklı anahtarla şifrelenmiş veya bozuksa uygulamayı çökertme
    return '';
  }
}

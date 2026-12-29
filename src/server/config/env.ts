import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATA_DIR: z.string().trim().min(1).default('./data'),
  APP_URL: z.string().trim().optional().default(''),
  OWNER_USERNAME: z.string().trim().optional().default(''),
  OWNER_PASSWORD: z.string().optional().default(''),
  KICK_CLIENT_ID: z.string().trim().optional().default(''),
  KICK_CLIENT_SECRET: z.string().trim().optional().default(''),
  KICK_REDIRECT_URI: z.string().trim().optional().default(''),
  ENCRYPTION_KEY: z.string().trim().optional().default(''),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
});

export interface AppConfig {
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  dataDir: string;
  dbPath: string;
  appUrl: string;
  ownerUsername: string;
  ownerPassword: string;
  kickClientId: string;
  kickClientSecret: string;
  kickRedirectUri: string;
  encryptionKey: Buffer;
  encryptionKeyConfigured: boolean;
  kickOAuthConfigured: boolean;
  sessionTtlHours: number;
  cookieSecure: 'auto' | 'true' | 'false';
}

function resolveEncryptionKey(rawKey: string, dataDir: string, nodeEnv: string): { key: Buffer; configured: boolean } {
  if (rawKey && rawKey.length >= 16) {

    const key = /^[0-9a-fA-F]{64}$/.test(rawKey)
      ? Buffer.from(rawKey, 'hex')
      : crypto.createHash('sha256').update(rawKey, 'utf8').digest();
    return { key, configured: true };
  }

  const keyFilePath = path.join(dataDir, '.instance-encryption-key');
  if (nodeEnv !== 'test') {
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(keyFilePath)) {
      const existing = fs.readFileSync(keyFilePath, 'utf8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(existing)) {
        return { key: Buffer.from(existing, 'hex'), configured: false };
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFilePath, generated.toString('hex'), { mode: 0o600 });
    return { key: generated, configured: false };
  }

  return {
    key: crypto.createHash('sha256').update('test-ephemeral-encryption-key').digest(),
    configured: false,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  const resolvedDataDir = path.resolve(parsed.DATA_DIR);
  const { key, configured } = resolveEncryptionKey(parsed.ENCRYPTION_KEY, resolvedDataDir, parsed.NODE_ENV);

  const normalizedAppUrl = parsed.APP_URL.replace(/\/+$/, '');
  const kickRedirectUri =
    parsed.KICK_REDIRECT_URI ||
    (normalizedAppUrl ? `${normalizedAppUrl}/auth/kick/callback` : '');

  return {
    port: parsed.PORT ?? parsed.SERVER_PORT ?? 3000,
    nodeEnv: parsed.NODE_ENV,
    dataDir: resolvedDataDir,
    dbPath: parsed.NODE_ENV === 'test' && parsed.DATA_DIR === ':memory:'
      ? ':memory:'
      : path.join(resolvedDataDir, 'mansourko-control.db'),
    appUrl: normalizedAppUrl,
    ownerUsername: parsed.OWNER_USERNAME,
    ownerPassword: parsed.OWNER_PASSWORD,
    kickClientId: parsed.KICK_CLIENT_ID,
    kickClientSecret: parsed.KICK_CLIENT_SECRET,
    kickRedirectUri,
    encryptionKey: key,
    encryptionKeyConfigured: configured,
    kickOAuthConfigured: Boolean(parsed.KICK_CLIENT_ID && parsed.KICK_CLIENT_SECRET),
    sessionTtlHours: parsed.SESSION_TTL_HOURS,
    cookieSecure: parsed.COOKIE_SECURE,
  };
}

import { createEnv } from '@t3-oss/env-nextjs'
import { MongoClient, ReadPreference } from 'mongodb'
import { z } from 'zod'
import { DEFAULT_DB_NAME } from '@/db/indexes'

function isParsable(uri: string): boolean {
  try {
    // As in createClient, which overrides what the address says about reads.
    new MongoClient(uri, { readPreference: ReadPreference.primary })
    return true
  } catch {
    return false
  }
}

export const env = createEnv({
  server: {
    // Not .url(): multi-host seedlist URIs (mongodb://h1:p,h2:p,…) are legal
    // connection strings but fail WHATWG URL parsing.
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'must be a mongodb:// or mongodb+srv:// URI')
      // The client is created on first use, so a URI the driver cannot parse
      // (an unescaped @ in the password) has to fail the build here.
      .refine(isParsable, 'must be a connection string the MongoDB driver can parse'),
    MONGODB_DB: z.string().min(1).default(DEFAULT_DB_NAME),
    AUTH_SECRET: z.string().min(1),
    AUTH_TWITCH_ID: z.string().min(1),
    AUTH_TWITCH_SECRET: z.string().min(1),
    AUTH_GOOGLE_ID: z.string().min(1),
    AUTH_GOOGLE_SECRET: z.string().min(1),
    TOKEN_ENC_KEY: z.string().min(1),
    CRON_SECRET: z.string().min(1),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    // Set by Vercel itself: production, preview or development.
    VERCEL_ENV: z.string().optional(),
    // Set by Cloud Run itself, at runtime only: the name of the service.
    K_SERVICE: z.string().optional(),
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  },
  client: {
    NEXT_PUBLIC_APP_URL: z.url(),
  },
  runtimeEnv: {
    MONGODB_URI: process.env.MONGODB_URI,
    MONGODB_DB: process.env.MONGODB_DB,
    AUTH_SECRET: process.env.AUTH_SECRET,
    AUTH_TWITCH_ID: process.env.AUTH_TWITCH_ID,
    AUTH_TWITCH_SECRET: process.env.AUTH_TWITCH_SECRET,
    AUTH_GOOGLE_ID: process.env.AUTH_GOOGLE_ID,
    AUTH_GOOGLE_SECRET: process.env.AUTH_GOOGLE_SECRET,
    TOKEN_ENC_KEY: process.env.TOKEN_ENC_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    VERCEL_ENV: process.env.VERCEL_ENV,
    K_SERVICE: process.env.K_SERVICE,
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  },
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  // A present-but-empty line in .env (e.g. `NEXT_PUBLIC_APP_URL=`) must behave as
  // unset — otherwise optional vars fail their .min(1)/.url() checks on "".
  emptyStringAsUndefined: true,
})

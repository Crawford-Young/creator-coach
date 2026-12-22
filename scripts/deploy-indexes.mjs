#!/usr/bin/env node
// Switched off for now, see "Indexes are code" in CLAUDE.md. When on, it is the
// first step of the Vercel build (`buildCommand` in vercel.json): a production
// deploy updates the production indexes before `next build`. If that fails,
// the build fails and the current site stays up. Preview and development
// builds skip it. Without VERCEL_ENV the build fails: skipping could put
// production live without its indexes, and nobody would notice.

const SKIPPED_ENVIRONMENTS = ['preview', 'development']
const vercelEnv = process.env.VERCEL_ENV

if (vercelEnv === 'production') {
  await import('./db-indexes.mjs')
} else if (vercelEnv && SKIPPED_ENVIRONMENTS.includes(vercelEnv)) {
  console.log('Not a production deploy: database indexes left alone')
} else {
  console.error(
    'VERCEL_ENV is missing or unknown, so this may be a production deploy: stopping. ' +
      'Turn on "Enable access to System Environment Variables" in the Vercel project settings.',
  )
  process.exitCode = 1
}

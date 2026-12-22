#!/usr/bin/env node
// First step of the Vercel build (`buildCommand` in vercel.json): a production
// deploy updates the production indexes before `next build`. If that fails,
// the build fails and the current site stays up. Every other build skips it.

if (process.env.VERCEL_ENV === 'production') {
  await import('./db-indexes.mjs')
} else {
  console.log('Not a production deploy: database indexes left alone')
}

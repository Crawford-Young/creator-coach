import pino, { type LoggerOptions } from 'pino'

function loggerOptions(): LoggerOptions {
  // Unit tests drive failure paths on purpose; logging them buries real failures.
  if (process.env.NODE_ENV === 'test') return { level: 'silent' }
  if (process.env.NODE_ENV === 'production') return { level: 'info' }
  return {
    level: 'debug',
    transport: {
      target: 'pino-pretty',
      options: {
        colorize: true,
      },
    },
  }
}

export const logger = pino(loggerOptions())

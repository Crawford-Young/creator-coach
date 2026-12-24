// Preload for scripts/db-indexes.mjs (node --import): makes the MongoDB driver
// fail with a fake address in its message, so a test can look for it in the output.
import { Collection, Db, MongoClient } from 'mongodb'

const MESSAGE = 'driver fault at mongodb+srv://someone:hunter2@db.example'
const fault = process.env.DRIVER_FAULT
const { close, connect } = MongoClient.prototype
const { createCollection } = Db.prototype

if (fault === 'close') {
  MongoClient.prototype.close = async function (...args) {
    await close.apply(this, args)
    throw new Error(MESSAGE)
  }
} else if (fault === 'drop') {
  Collection.prototype.dropIndex = async () => {
    throw new Error(MESSAGE)
  }
} else if (fault === 'notfound') {
  MongoClient.prototype.connect = async () => {
    throw Object.assign(new Error(MESSAGE), { code: 'ENOTFOUND' })
  }
} else if (fault === 'hang') {
  Collection.prototype.createIndex = () => new Promise(() => {})
} else if (fault === 'kill') {
  if (process.argv[1]?.endsWith('db-indexes.mjs')) process.kill(process.pid, 'SIGKILL')
} else if (fault === 'insert-first') {
  // Another writer gets in just before the script's create.
  Db.prototype.createCollection = async function (name, options) {
    await this.collection(name).insertOne({ seenAt: new Date() })
    return createCollection.call(this, name, options)
  }
} else if (fault === 'crash') {
  // Not caught by the script's own handlers, and an exit status no code has.
  if (process.argv[1]?.endsWith('db-indexes.mjs')) process.exit(134)
} else {
  MongoClient.prototype.connect = async function (...args) {
    const client = await connect.apply(this, args)
    if (fault === 'throw') {
      setImmediate(() => {
        throw new Error(MESSAGE)
      })
    }
    if (fault === 'reject') void Promise.reject(new Error(MESSAGE))
    if (fault === 'warn') process.emitWarning(MESSAGE)
    return client
  }
}

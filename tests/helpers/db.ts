// Starts a throwaway in-memory MongoDB for one test file and points the app's
// connectDB() at it. Nothing here can reach a real database: MONGODB_URI is
// always overwritten with the in-memory server's address before any app code
// that reads it is imported.
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"

let server: MongoMemoryServer | null = null

export async function startTestDb() {
  server = await MongoMemoryServer.create()
  const uri = server.getUri("instapeels-test")
  process.env.MONGODB_URI = uri
  // lib/db.ts caches the connection on global.mongoose
  const g = global as any
  g.mongoose = { conn: null, promise: null }
  await mongoose.connect(uri)
  g.mongoose.conn = mongoose
  return uri
}

export async function clearTestDb() {
  const collections = await mongoose.connection.db!.collections()
  await Promise.all(collections.map((c) => c.deleteMany({})))
}

export async function stopTestDb() {
  await mongoose.disconnect()
  await server?.stop()
  server = null
}

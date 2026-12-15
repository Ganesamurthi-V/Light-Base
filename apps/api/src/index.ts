import http from 'http'
import { config } from './config.js'
import { createApp, VERSION } from './app.js'
import { pool, testConnection } from './database/pool.js'
import { runMigrations } from './database/migrations/runner.js'
import { reconcileProjects } from './projects/provisioning.js'
import { seedPlatformAdmin } from './platform/platformAuthRoutes.js'
import { attachRealtimeServer, stopRealtime } from './realtime/realtimeServer.js'
import { initStorage } from './storage/drivers.js'
import { scheduleMaintenance } from './jobs/maintenance.js'
import { closeAllProjectPools } from './database/projectDb.js'

async function bootstrap(): Promise<void> {
  await testConnection()
  await runMigrations()
  await reconcileProjects()
  await seedPlatformAdmin()
  await initStorage()

  const app = createApp()
  const httpServer = http.createServer(app)
  attachRealtimeServer(httpServer)
  scheduleMaintenance()

  httpServer.listen(config.port, () => {
    console.log(`
  ╔══════════════════════════════════════════╗
  ║       Supabase-Lite API  v${VERSION.padEnd(15)}║
  ║  http://localhost:${String(config.port).padEnd(23)}║
  ║  env: ${config.nodeEnv.padEnd(35)}║
  ╚══════════════════════════════════════════╝
    `)
  })

  const shutdown = async (signal: string) => {
    console.log(`[api] ${signal} received, shutting down…`)
    httpServer.close()
    await stopRealtime()
    await closeAllProjectPools()
    await pool.end().catch(() => {})
    process.exit(0)
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err)
  process.exit(1)
})

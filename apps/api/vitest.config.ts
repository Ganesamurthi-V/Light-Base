import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: process.env.JWT_SECRET ?? 'test-secret-test-secret-test-secret-test-secret',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/supabase_lite_test',
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_PATH: process.env.TEST_STORAGE_PATH ?? './.test-storage',
      REQUEST_LOGGING: 'true',
    },
  },
})

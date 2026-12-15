// tsc does not copy .sql files; copy migrations next to the compiled runner
import { cpSync } from 'fs'
cpSync('src/database/migrations/files', 'dist/database/migrations/files', { recursive: true })

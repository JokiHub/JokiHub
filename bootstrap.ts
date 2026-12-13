import { config } from 'dotenv'

if (!process.env.NODE_ENV) process.env.NODE_ENV = 'development'

const envFile = process.env.NODE_ENV === 'production' ? '.env.production.local' : '.env.development.local'
config({ path: envFile, quiet: true })

await import('./server.ts')

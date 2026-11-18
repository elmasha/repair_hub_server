import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import routes from './routes/index.js'
import { notFound, errorHandler } from './middleware/error.js'

export function createApp() {
  const app = express()

  // 1. Tell Express to trust Railway's reverse proxy (fixes IP addresses for rate limiting)
  app.set('trust proxy', 1)
  app.disable('x-powered-by')

  // 2. Standard security headers
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))

  // 3. The CORS Master List
  // You can either hardcode the list (like the example) OR use the env variable we set up earlier.
  // Here is the hybrid approach (uses env var if it exists, otherwise falls back to this list):
  const allowedOrigins = process.env.CORS_ORIGIN 
    ? process.env.CORS_ORIGIN.split(',') 
    : [
        'https://repairhubweb.netlify.app',
        'http://localhost:3000',
        'http://localhost:3002' // Added this in case your admin panel runs on 3002cc
      ]

  app.use(cors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id']
  }))

  // 4. Body parsers
  app.use(express.json({ limit: '1mb' }))
  app.use(express.urlencoded({ extended: false, limit: '64kb' }))

  // 5. Health check (Railway needs this at a predictable path)
  app.get('/api/health', (_req, res) =>
    res.json({ status: 'ok', db: 'mysql', time: new Date().toISOString() })
  )

  // 6. Mount routes
  app.use('/api', routes)

  // 7. Error handling
  app.use(notFound)
  app.use(errorHandler)

  return app
}
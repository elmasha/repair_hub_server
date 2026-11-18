import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import routes from './routes/index.js'
import { notFound, errorHandler } from './middleware/error.js'

export function createApp() {
  const app = express()

  app.use(helmet())
  app.use(cors({
    origin: process.env.CORS_ORIGIN || 'https://repairhubweb.netlify.app',
    credentials: true
  }))
  app.use(express.json({ limit: '1mb' }))

  // Health check
  app.get('/api/health', (_req, res) =>
    res.json({ status: 'ok', db: 'mysql', time: new Date().toISOString() })
  )

  // Mount all routes...
  app.use('/api', routes)

  // Error handling
  app.use(notFound)
  app.use(errorHandler)

  return app
}
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import routes from './routes/index.js'
import { notFound, errorHandler } from './middleware/error.js'

export function createApp() {
  const app = express()

  app.use(helmet())

  // 1. Split the allowed origins by comma
  const allowedOrigins = process.env.CORS_ORIGIN 
    ? process.env.CORS_ORIGIN.split(',') 
    : ['http://localhost:3000']

  app.use(cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps, curl, or Postman)
      if (!origin) return callback(null, true)
      
      // Check if the request origin is in the allowed list
      if (allowedOrigins.includes(origin)) {
        callback(null, true)
      } else {
        console.log('🚫 Blocked by CORS:', origin)
        callback(new Error('Not allowed by CORS'))
      }
    },
    credentials: true
  }))

  app.use(express.json({ limit: '1mb' }))

  app.get('/api/health', (_req, res) =>
    res.json({ status: 'ok', db: 'mysql', time: new Date().toISOString() })
  )

  app.use('/api', routes)

  app.use(notFound)
  app.use(errorHandler)

  return app
}
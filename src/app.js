import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import routes from './routes/index.js'
import { notFound, errorHandler } from './middleware/error.js'

// Optional: If you implement these later, uncomment them
// import requestId from './middleware/requestId.js'
// import requestLogger from './middleware/logger.js'
// import { globalLimiter } from './middleware/rateLimit.js'

export function createApp() {
  const app = express()

  // 1. Trust Railway's proxy & disable x-powered-by
  app.set('trust proxy', 1)
  app.disable('x-powered-by')

  // 2. Security & Middlewares
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
  
  // 3. The exact CORS setup from your example
  app.use(cors({
    origin: [
      'https://repairhubweb.netlify.app',   // Your main Netlify frontend
      'https://admin-repairhub.netlify.app', // (Optional) Your future Admin Netlify site
      'http://localhost:3000',
      'http://localhost:4000'               // In case you run admin locally
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], // Added PATCH for your repairs
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id']
  }))

  // 4. Strict body limits (matches your example)
  app.use(express.json({ limit: '256kb' }))
  app.use(express.urlencoded({ extended: false, limit: '64kb' }))

  // app.use(requestId)
  // app.use(requestLogger)

  // 5. Root — friendly info page
  app.get('/', (_req, res) => {
    res.json({
      service: 'RepairHub API',
      version: '1.0.0',
      env: process.env.NODE_ENV || 'development',
      status: 'running',
      health: '/api/health',
      api: '/api',
      endpoints: {
        auth:     '/api/auth',
        customers:'/api/customers',
        repairs:  '/api/repairs',
        inventory:'/api/parts',
        sales:    '/api/sales',
        system:   '/api/system' // Your Super Admin route
      }
    })
  })

  // 6. Health probe — required by Railway (placed at /api/health)
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', db: 'mysql', ts: new Date().toISOString() })
  })

  // 7. Rate Limiting (Uncomment once you create the file)
  // app.use('/api', globalLimiter)

  // 8. Mount all routes
  app.use('/api', routes)

  // 9. Error Handling
  app.use(notFound)
  app.use(errorHandler)

  return app
}
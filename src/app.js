import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { createServer } from 'http' // <-- Add this
import { Server } from 'socket.io'  // <-- Add this
import routes from './routes/index.js'
import { notFound, errorHandler } from './middleware/error.js'

export function createApp() {
  const app = express()

  // 1. Trust Railway's proxy & disable x-powered-by
  app.set('trust proxy', 1)
  app.disable('x-powered-by')

  // 2. Security & Middlewares
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
  
  // 3. CORS setup
  app.use(cors({
    origin: [
      'https://repairhubweb.netlify.app',
      'https://admin-repairhub.netlify.app',
      'http://localhost:3000',
      'http://localhost:4000'
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id']
  }))

  // 4. Strict body limits
  app.use(express.json({ limit: '256kb' }))
  app.use(express.urlencoded({ extended: false, limit: '64kb' }))

  // 5. Root info page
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
        system:   '/api/system'
      }
    })
  })

  // 6. Health probe
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', db: 'mysql', ts: new Date().toISOString() })
  })

  // 7. Mount all routes
  app.use('/api', routes)

  // 8. Error Handling
  app.use(notFound)
  app.use(errorHandler)

  // 9. Setup Socket.IO
  const httpServer = createServer(app)
  const io = new Server(httpServer, {
    cors: {
      origin: [
        'https://repairhubweb.netlify.app',
        'https://admin-repairhub.netlify.app',
        'http://localhost:3000',
        'http://localhost:4000'
      ],
      methods: ['GET', 'POST']
    }
  })

  // Make io accessible in routes/controllers
  app.set('io', io)

  io.on('connection', (socket) => {
    console.log('🔌 Client connected:', socket.id)

    socket.on('join_business', (businessId) => {
      socket.join(`business_${businessId}`)
      console.log(`👤 User joined room: business_${businessId}`)
    })

    socket.on('disconnect', () => {
      console.log('🔌 Client disconnected')
    })
  })

  return { app, httpServer }
}
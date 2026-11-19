import 'dotenv/config'
import { createApp } from './app.js'

const PORT = Number(process.env.PORT) || 4000

// Destructure both app and httpServer
const { httpServer } = createApp()

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`API running on port ${PORT}`)
  console.log(`Health check available at /api/health`)
})
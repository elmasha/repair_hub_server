import 'dotenv/config'
import { createApp } from './app.js'

const PORT = Number(process.env.PORT) || 4000

// 🟢 CRITICAL FIX: Pass '0.0.0.0' as the second argument
createApp().listen(PORT, '0.0.0.0', () => {
  console.log(`API running on port ${PORT}`)
  console.log(`Health check available at /api/health`)
})
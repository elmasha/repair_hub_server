// apps/api/src/lib/redis.js
import Redis from 'ioredis'

let redis

if (process.env.REDIS_URL) {
  // 🌐 PRODUCTION: Use real Redis (Railway injects REDIS_URL)
  redis = new Redis(process.env.REDIS_URL)
  
  redis.on('connect', () => console.log('✅ Connected to Real Redis'))
  redis.on('error', (err) => console.error('❌ Redis Error:', err))
} else {
  // 💻 LOCAL: Use your in-memory mock
  console.log('✅ Using In-Memory Mock Redis (No REDIS_URL found)')
  
  const store = new Map()
  
  redis = {
    on: (event, callback) => {
      if (event === 'connect') setTimeout(callback, 10)
    },
    setex: async (key, seconds, value) => {
      store.set(key, value)
      setTimeout(() => store.delete(key), seconds * 1000)
    },
    get: async (key) => {
      return store.get(key) || null
    },
    del: async (key) => {
      store.delete(key)
    },
    incr: async (key) => {
      const current = parseInt(store.get(key) || '0', 10) + 1
      store.set(key, current.toString())
      return current
    },
    expire: async (key, seconds) => {
      const val = store.get(key)
      if (val) {
        store.set(key, val)
        setTimeout(() => store.delete(key), seconds * 1000)
      }
    }
  }
}

export { redis }
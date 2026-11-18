import { redis } from '../lib/redis.js'

export const loginRateLimit = async (req, res, next) => {
  try {
    const ip = req.ip
    const key = `rate:login:${ip}`
    
    // Increment attempts for this IP
    const attempts = await redis.incr(key)
    
    // If it's the first attempt, set the window to 15 minutes (900 seconds)
    if (attempts === 1) {
      await redis.expire(key, 900)
    }

    // Block if more than 5 attempts
    if (attempts > 5) {
      return res.status(429).json({ 
        error: 'Too many login attempts. Please try again in 15 minutes.' 
      })
    }

    next()
  } catch (error) {
    next(error)
  }
}
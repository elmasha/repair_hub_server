// Local Mock Redis (No installation required)
const store = new Map()

export const redis = {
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

console.log('✅ Using In-Memory Mock Redis (No installation required)')
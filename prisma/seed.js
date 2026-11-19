import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()

async function main() {
  // -------------------------------------------------------------------------
  // 1. SEED PLANS
  // -------------------------------------------------------------------------
  const plans = [
    {
      code: 'starter',
      name: 'Starter',
      priceKes: 1500,
      maxBranches: 1,
      maxUsers: 2,
      maxRepairs: 100,
      features: { csvImport: false, multiBranch: false }
    },
    {
      code: 'pro',
      name: 'Pro',
      priceKes: 3500,
      maxBranches: 3,
      maxUsers: 8,
      maxRepairs: null,
      features: { csvImport: true, multiBranch: true }
    }
  ]

  for (const p of plans) {
    await prisma.plan.upsert({
      where: { code: p.code },
      update: p,
      create: p,
    })
  }
  console.log('✅ Plans seeded')

  // -------------------------------------------------------------------------
  // 2. SEED BRANDS & DEVICE MODELS
  // -------------------------------------------------------------------------
  const brandData = [
    {
      name: 'Apple',
      models: ['iPhone 11', 'iPhone 12', 'iPhone 13', 'iPhone 14', 'iPhone 15', 'iPhone 15 Pro', 'iPad 9th Gen']
    },
    {
      name: 'Samsung',
      models: ['Galaxy S21', 'Galaxy S22', 'Galaxy S23', 'Galaxy A14', 'Galaxy A54', 'Galaxy Note 20']
    },
    {
      name: 'Tecno',
      models: ['Camon 20', 'Camon 30', 'Spark 10', 'Spark 20', 'Pova 5']
    },
    {
      name: 'Infinix',
      models: ['Hot 30', 'Note 30', 'Zero 30', 'Smart 8']
    },
    {
      name: 'Xiaomi',
      models: ['Redmi Note 12', 'Redmi Note 13', 'Poco X5', 'Xiaomi 13']
    },
    {
      name: 'Oppo',
      models: ['Reno 8', 'Reno 10', 'A78', 'A98']
    },
    {
      name: 'Nokia',
      models: ['G21', 'G22', 'C31', 'X30']
    },
    {
      name: 'Google',
      models: ['Pixel 6a', 'Pixel 7', 'Pixel 8', 'Pixel 8 Pro']
    }
  ]

  for (const b of brandData) {
    await prisma.brand.upsert({
      where: { name: b.name },
      update: {},
      create: {
        name: b.name,
        models: {
          create: b.models.map((m) => ({ name: m }))
        }
      }
    })
  }
  console.log('✅ Brands and Device Models seeded')
}

main()
  .catch(e => console.error(e))
  .finally(async () => await prisma.$disconnect())
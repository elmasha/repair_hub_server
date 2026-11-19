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
  // 2. SEED BRANDS & DEVICE MODELS (2019 to Present)
  // -------------------------------------------------------------------------
  const brandData = [
    {
      name: 'Apple',
      models: [
        // 2019 and older
        'iPhone 6', 'iPhone 6 Plus', 'iPhone 6s', 'iPhone 6s Plus',
        'iPhone SE (1st Gen)', 'iPhone 7', 'iPhone 7 Plus',
        'iPhone 8', 'iPhone 8 Plus', 'iPhone X', 'iPhone XR', 'iPhone XS', 'iPhone XS Max',
        // 2020 to Present
        'iPhone 11', 'iPhone 11 Pro', 'iPhone 11 Pro Max',
        'iPhone SE (2nd Gen)', 'iPhone 12 Mini', 'iPhone 12', 'iPhone 12 Pro', 'iPhone 12 Pro Max',
        'iPhone 13 Mini', 'iPhone 13', 'iPhone 13 Pro', 'iPhone 13 Pro Max',
        'iPhone SE (3rd Gen)', 'iPhone 14', 'iPhone 14 Plus', 'iPhone 14 Pro', 'iPhone 14 Pro Max',
        'iPhone 15', 'iPhone 15 Plus', 'iPhone 15 Pro', 'iPhone 15 Pro Max',
        'iPad 9th Gen', 'iPad Air 4', 'iPad Pro 11"'
      ]
    },
    {
      name: 'Samsung',
      models: [
        // 2019
        'Galaxy S10', 'Galaxy S10+', 'Galaxy S10e', 'Galaxy Note 10', 'Galaxy Note 10+', 'Galaxy A50', 'Galaxy A30', 'Galaxy A10',
        // 2020
        'Galaxy S20', 'Galaxy S20+', 'Galaxy S20 Ultra', 'Galaxy Note 20', 'Galaxy Note 20 Ultra', 'Galaxy A51', 'Galaxy A71', 'Galaxy A21s',
        // 2021
        'Galaxy S21', 'Galaxy S21+', 'Galaxy S21 Ultra', 'Galaxy A52', 'Galaxy A32', 'Galaxy A12',
        // 2022
        'Galaxy S22', 'Galaxy S22+', 'Galaxy S22 Ultra', 'Galaxy A53', 'Galaxy A33', 'Galaxy A13',
        // 2023
        'Galaxy S23', 'Galaxy S23+', 'Galaxy S23 Ultra', 'Galaxy A54', 'Galaxy A34', 'Galaxy A14',
        // 2024
        'Galaxy S24', 'Galaxy S24+', 'Galaxy S24 Ultra', 'Galaxy A55', 'Galaxy A35', 'Galaxy A15'
      ]
    },
    {
      name: 'Tecno',
      models: [
        // 2019
        'Camon 12', 'Camon 12 Air', 'Spark 4', 'Spark 4 Air', 'Pova',
        // 2020
        'Camon 15', 'Camon 16', 'Spark 5', 'Spark 6',
        // 2021
        'Camon 17', 'Camon 18', 'Spark 7', 'Spark 8', 'Pova 2',
        // 2022
        'Camon 19', 'Camon 20', 'Spark 9', 'Spark 10', 'Pova 3', 'Pova 4',
        // 2023
        'Camon 20 Pro', 'Camon 30', 'Spark 20', 'Pova 5', 'Phantom X2',
        // 2024
        'Camon 30 Pro', 'Spark 20 Pro', 'Pova 6', 'Phantom V Flip'
      ]
    },
    {
      name: 'Infinix',
      models: [
        // 2019
        'Hot 8', 'Hot 8 Lite', 'Note 6', 'Note 7', 'Smart 3', 'Smart 4',
        // 2020
        'Hot 9', 'Hot 10', 'Note 7', 'Smart 5',
        // 2021
        'Hot 11', 'Note 10', 'Note 11', 'Smart 6',
        // 2022
        'Hot 12', 'Note 12', 'Smart 7', 'Zero 5G',
        // 2023
        'Hot 30', 'Note 30', 'Note 30 Pro', 'Smart 8', 'Zero 30',
        // 2024
        'Hot 40', 'Note 40', 'Note 40 Pro', 'Smart 9'
      ]
    },
    {
      name: 'Xiaomi',
      models: [
        // 2019
        'Redmi Note 7', 'Redmi Note 7 Pro', 'Redmi Note 8', 'Redmi Note 8 Pro', 'Redmi 7', 'Mi 9',
        // 2020
        'Redmi Note 9', 'Redmi Note 9 Pro', 'Mi 10', 'Redmi 9', 'Poco X2',
        // 2021
        'Redmi Note 10', 'Redmi Note 10 Pro', 'Mi 11', 'Poco X3', 'Poco F3',
        // 2022
        'Redmi Note 11', 'Redmi Note 11 Pro', 'Xiaomi 12', 'Poco X4', 'Poco F4',
        // 2023
        'Redmi Note 12', 'Redmi Note 12 Pro', 'Xiaomi 13', 'Poco X5', 'Poco F5',
        // 2024
        'Redmi Note 13', 'Redmi Note 13 Pro', 'Xiaomi 14', 'Poco X6', 'Poco F6'
      ]
    },
    {
      name: 'Oppo',
      models: [
        // 2019
        'Reno', 'Reno 2', 'A9', 'A5s',
        // 2020
        'Reno 3', 'Reno 4', 'A31', 'A15',
        // 2021
        'Reno 5', 'Reno 6', 'A54', 'A16',
        // 2022
        'Reno 7', 'Reno 8', 'A77', 'A57',
        // 2023
        'Reno 10', 'Reno 11', 'A78', 'A58', 'A98',
        // 2024
        'Reno 12', 'A79', 'A18'
      ]
    },
    {
      name: 'Nokia',
      models: [
        // 2019
        'Nokia 4.2', 'Nokia 6.2', 'Nokia 7.2', 'Nokia 9 PureView',
        // 2020
        'Nokia 2.3', 'Nokia 5.3', 'Nokia 8.3',
        // 2021
        'Nokia G10', 'Nokia G20', 'Nokia X20',
        // 2022
        'Nokia G21', 'Nokia G11', 'Nokia C31',
        // 2023
        'Nokia G22', 'Nokia C32',
        // 2024
        'Nokia G42', 'Nokia X30'
      ]
    },
    {
      name: 'Google',
      models: [
        // 2019
        'Pixel 3a', 'Pixel 3a XL', 'Pixel 4', 'Pixel 4 XL',
        // 2020
        'Pixel 4a', 'Pixel 5',
        // 2021
        'Pixel 6', 'Pixel 6 Pro', 'Pixel 6a',
        // 2022
        'Pixel 7', 'Pixel 7 Pro', 'Pixel 7a',
        // 2023
        'Pixel 8', 'Pixel 8 Pro'
      ]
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
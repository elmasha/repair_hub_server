import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()

async function main() {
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
}

main()
  .catch(e => console.error(e))
  .finally(async () => await prisma.$disconnect())
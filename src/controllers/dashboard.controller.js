import { prisma } from '../lib/prisma.js'

export const getDashboard = async (req, res, next) => {
  try {
    const { businessId } = req.user
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const startOfWeek = new Date(startOfToday)
    startOfWeek.setDate(startOfToday.getDate() - startOfToday.getDay())
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)

    const [activeRepairs, lowStockCount, totalCustomers, todayAgg, weekAgg, monthAgg, allTimeAgg, recentRepairs, lowStockParts] = await Promise.all([
      prisma.repairTicket.count({ where: { businessId, status: { notIn: ['COMPLETED', 'DELIVERED', 'CANCELLED'] } } }),
      prisma.part.count({ where: { businessId, quantity: { lt: 5 } } }),
      prisma.customer.count({ where: { businessId, deletedAt: null } }),
      prisma.payment.aggregate({ where: { businessId, createdAt: { gte: startOfToday } }, _sum: { amount: true } }),
      prisma.payment.aggregate({ where: { businessId, createdAt: { gte: startOfWeek } }, _sum: { amount: true } }),
      prisma.payment.aggregate({ where: { businessId, createdAt: { gte: startOfMonth } }, _sum: { amount: true } }),
      prisma.payment.aggregate({ where: { businessId }, _sum: { amount: true } }),
      prisma.repairTicket.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 4, include: { customer: { select: { id: true, name: true } } } }),
      prisma.part.findMany({ where: { businessId, quantity: { lt: 5 } }, orderBy: { quantity: 'asc' }, take: 3, select: { id: true, name: true, quantity: true } }),
    ])

    const today = todayAgg._sum.amount || 0
    res.json({
      stats: { activeRepairs, todaySales: today, lowStock: lowStockCount, totalCustomers },
      periodStats: { today, week: weekAgg._sum.amount || 0, month: monthAgg._sum.amount || 0, allTime: allTimeAgg._sum.amount || 0 },
      recentRepairs,
      lowStockParts,
    })
  } catch (e) { next(e) }
}
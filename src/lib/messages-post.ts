// System lines in a booking's messages. Kept apart from messages-server so the
// booking, refund and arrival code can use it without importing each other.
import { prisma } from '@/lib/prisma'
import { systemLine } from '@/lib/messages'

// BOOKING_MESSAGES=off hides the whole feature.
export const messagesOn = () => process.env.BOOKING_MESSAGES !== 'off'

// Never throws: a booking must not fail over a message.
export async function postSystem(bookingId: string, event: string, name?: string) {
  const body = systemLine(event, name)
  if (!body || !messagesOn()) return
  try {
    const b = await prisma.booking.findUnique({ where: { id: bookingId }, select: { unit: true } })
    if (b?.unit === 'session') await prisma.bookingMessage.create({ data: { bookingId, kind: 'system', side: 'system', body } })
  } catch (e) {
    console.error('Booking message line failed:', e)
  }
}

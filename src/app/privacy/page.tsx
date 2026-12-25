import Navbar from '@/components/Navbar'
import { pageMeta } from '@/lib/seo-metadata'
import Footer from '@/components/Footer'
import { PHONE_DISPLAY } from '@/lib/contact'
import type { Metadata } from 'next'

export const metadata: Metadata = pageMeta({ title: "Privacy Policy", description: "How ALLIO collects, uses and protects your personal information, and the choices you have.", path: '/privacy' })

const sections = [
  {
    heading: '1. Information We Collect',
    body: `When you create an account, submit an enquiry, or contact us, we collect information such as your name, email address, phone number, and the content of your message. If you create an account, your name, email, optional phone number and a one-way hash of your password are stored in our own database. We never store your password itself.`,
  },
  {
    heading: '2. How We Use Your Information',
    body: `We use your information to respond to enquiries, process reservations and payments, manage your account, and communicate with you about assets or services you've shown interest in. We do not sell your personal data.`,
  },
  {
    heading: '3. Third-Party Services',
    body: `We rely on trusted third parties to operate the Platform: Vercel (hosting and file storage), Neon (database), Paystack (payment processing), Brevo (email delivery), and WhatsApp (for direct client communication). Each processes data under its own privacy terms.`,
  },
  {
    heading: '4. Data Retention',
    body: `We retain enquiry and account information for as long as needed to provide our services and meet legal obligations, and delete it on request where we are not required to retain it. Messages and any location you choose to share in a Private Services booking can be read by you and the partner on that booking. ALLIO staff open them only for a recorded reason, such as a report. They are deleted 12 months after the booking ends, or once an open concern about it is closed.`,
  },
  {
    heading: '5. Your Rights',
    body: `Under the Nigeria Data Protection Act, you have the right to access, correct, or request deletion of your personal data. Contact us using the details below to exercise these rights.`,
  },
  {
    heading: '6. Cookies',
    body: `We use essential cookies to keep you signed in and remember preferences such as your selected currency. We do not use third-party advertising trackers.`,
  },
  {
    heading: '7. Contact',
    body: `For privacy questions or data requests, reach us via WhatsApp/phone at ${PHONE_DISPLAY}, or through our Contact page.`,
  },
]

export default function PrivacyPage() {
  return (
    <div style={{ background: '#f4f0e8', minHeight: '100vh' }}>
      <Navbar />

      <div className="pt-32 pb-12 px-6 md:px-12" style={{ borderBottom: '1px solid rgba(20,19,15,0.14)' }}>
        <div className="max-w-3xl mx-auto">
          <p className="text-xs tracking-[0.3em] uppercase mb-4" style={{ color: '#7a5c24', fontFamily: 'var(--font-inter)' }}>
            Legal
          </p>
          <h1 className="text-4xl md:text-5xl" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>
            Privacy Policy
          </h1>
          <p className="mt-3 text-xs" style={{ color: '#5e584c', fontFamily: 'var(--font-inter)' }}>
            Last updated 11 July 2026
          </p>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-6 md:px-12 py-16 space-y-10">
        {sections.map((s) => (
          <div key={s.heading}>
            <h2 className="text-base mb-3" style={{ fontFamily: 'var(--font-playfair)', color: '#14130f' }}>
              {s.heading}
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: '#5e584c', fontFamily: 'var(--font-inter)' }}>
              {s.body}
            </p>
          </div>
        ))}
      </div>

      <Footer />
    </div>
  )
}

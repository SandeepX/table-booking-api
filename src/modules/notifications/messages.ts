export type Language = 'en' | 'ne';

export function normalizeLanguage(value?: string | null): Language {
  return value === 'ne' ? 'ne' : 'en';
}

export const bookingEmailCopy = {
  en: {
    hello: (name: string) => `Hi ${name},`,
    brand: 'Mr. Incognito',
    heading: {
      confirmation: 'Your table booking is confirmed',
      reminder: 'Reminder: your table is coming up soon',
      cancellation: 'Your table booking has been cancelled',
      reschedule: 'Your booking details have been updated',
    },
    labels: {
      reference: 'Booking reference',
      table: 'Table',
      dateTime: 'Date & time',
      partySize: 'Party size',
      deposit: 'Deposit',
      notes: 'Notes',
      cancellationReason: 'Cancellation reason',
      checkInCode: 'Check-in code',
    },
    dateTimeValue: (startsAt: string, endsAt: string) =>
      `${startsAt} - ${endsAt} (Nepal time)`,
    refundPending:
      'Your paid deposit qualifies for a full refund and our team will process it shortly.',
    refundNotEligible:
      'Any deposit paid for this booking is not eligible for a refund under our cancellation policy.',
    closing: {
      confirmation:
        'Please arrive on time. Contact the restaurant if you need to change your booking.',
      reminder:
        'We look forward to welcoming you. Please let us know if your plans have changed.',
      cancellation: 'You can make a new reservation anytime on our website.',
      reschedule:
        'Please arrive at your updated time. Contact us if you need any further changes.',
    },
    qrHint: 'Show this QR code to staff when you arrive.',
  },
  ne: {
    hello: (name: string) => `नमस्ते ${name},`,
    brand: 'Mr. Incognito',
    heading: {
      confirmation: 'तपाईंको टेबल बुकिङ पक्का भयो',
      reminder: 'सम्झना: तपाईंको टेबलको समय नजिकिँदैछ',
      cancellation: 'तपाईंको टेबल बुकिङ रद्द भयो',
      reschedule: 'तपाईंको बुकिङ विवरण अपडेट भयो',
    },
    labels: {
      reference: 'बुकिङ नम्बर',
      table: 'टेबल',
      dateTime: 'मिति र समय',
      partySize: 'पाहुना संख्या',
      deposit: 'अग्रिम भुक्तानी',
      notes: 'नोट',
      cancellationReason: 'रद्द गर्ने कारण',
      checkInCode: 'चेक-इन कोड',
    },
    dateTimeValue: (startsAt: string, endsAt: string) =>
      `${startsAt} - ${endsAt} (नेपाली समय)`,
    refundPending:
      'तपाईंले तिर्नुभएको अग्रिम भुक्तानी पूरा फिर्ता हुनेछ। हाम्रो टोलीले छिट्टै प्रक्रिया पूरा गर्नेछ।',
    refundNotEligible:
      'रद्द नीति अनुसार यो बुकिङको अग्रिम भुक्तानी फिर्ता हुँदैन।',
    closing: {
      confirmation:
        'कृपया समयमै आउनुहोस्। बुकिङ बदल्न परेमा रेस्टुरेन्टमा सम्पर्क गर्नुहोस्।',
      reminder:
        'तपाईंलाई स्वागत गर्न हामी उत्सुक छौं। योजना बदलिएमा हामीलाई जानकारी दिनुहोस्।',
      cancellation:
        'तपाईं हाम्रो वेबसाइटबाट जहिलेसुकै नयाँ बुकिङ गर्न सक्नुहुन्छ।',
      reschedule:
        'कृपया अपडेट भएको समयमा आउनुहोस्। थप परिवर्तन चाहिएमा हामीलाई सम्पर्क गर्नुहोस्।',
    },
    qrHint: 'आउँदा यो QR कोड कर्मचारीलाई देखाउनुहोस्।',
  },
} as const;

export const waitlistEmailCopy = {
  en: {
    hello: (name: string) => `Hi ${name},`,
    subject: (when: string) => `A table just opened up: ${when}`,
    body: (partySize: number, when: string) =>
      `Good news. A table is now free for ${partySize} ${partySize === 1 ? 'guest' : 'guests'} around ${when} (Nepal time).`,
    link: 'Book it now',
    afterLink: 'before someone else takes it.',
    hold: 'This offer is held for 30 minutes. After that, the next guest on the waitlist is notified.',
    brand: 'Mr. Incognito',
  },
  ne: {
    hello: (name: string) => `नमस्ते ${name},`,
    subject: (when: string) => `टेबल खाली भयो: ${when}`,
    body: (partySize: number, when: string) =>
      `शुभ समाचार! ${when} (नेपाली समय) आसपास ${partySize} जनाको लागि टेबल खाली भयो।`,
    link: 'अहिले बुक गर्नुहोस्',
    afterLink: 'अरूले लिनु अघि।',
    hold: 'यो अवसर ३० मिनेटका लागि राखिएको छ। त्यसपछि पर्खाइ सूचीको अर्को पाहुनालाई जानकारी दिइनेछ।',
    brand: 'Mr. Incognito',
  },
} as const;

export const authEmailCopy = {
  en: {
    hello: (name: string) => `Hi ${name},`,
    brand: 'Mr. Incognito',
    verifySubject: 'Verify your Mr. Incognito email address',
    verifyBody: 'Confirm your email address to finish setting up your Mr. Incognito account:',
    verifyLink: 'Verify email',
    verifyFoot:
      'This link expires in 24 hours. If you did not create an account, you can ignore this email.',
    resetSubject: 'Reset your Mr. Incognito password',
    resetBody: 'Use the link below to choose a new password:',
    resetLink: 'Reset password',
    resetFoot:
      'This link expires in 30 minutes. If you did not request a password reset, you can ignore this email.',
  },
  ne: {
    hello: (name: string) => `नमस्ते ${name},`,
    brand: 'Mr. Incognito',
    verifySubject: 'Mr. Incognito इमेल ठेगाना प्रमाणित गर्नुहोस्',
    verifyBody: 'Mr. Incognito खाता पूरा गर्न आफ्नो इमेल ठेगाना प्रमाणित गर्नुहोस्:',
    verifyLink: 'इमेल प्रमाणित गर्नुहोस्',
    verifyFoot:
      'यो लिंक २४ घण्टामा समाप्त हुन्छ। खाता नबनाउनुभएको भए यो इमेल बेवास्ता गर्नुहोस्।',
    resetSubject: 'Mr. Incognito पासवर्ड रिसेट गर्नुहोस्',
    resetBody: 'नयाँ पासवर्ड रोज्न तलको लिंक प्रयोग गर्नुहोस्:',
    resetLink: 'पासवर्ड रिसेट गर्नुहोस्',
    resetFoot:
      'यो लिंक ३० मिनेटमा समाप्त हुन्छ। पासवर्ड रिसेट नमाग्नुभएको भए यो इमेल बेवास्ता गर्नुहोस्।',
  },
} as const;

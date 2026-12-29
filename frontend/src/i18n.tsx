import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type Language = 'en' | 'ne';

const STORAGE_KEY = 'aangan.language';

// English strings are the keys; Nepali is the translation.
const NE: Record<string, string> = {
  'Mr. Incognito · table reservations': 'Mr. Incognito · टेबल बुकिङ',
  'restaurant reservations': 'रेस्टुरेन्ट टेबल बुकिङ',
  'A table for': 'हरेक अवसरका लागि',
  'every occasion.': 'टेबल।',
  'Check live availability, reserve in a few taps, and confirm your table with a deposit via eSewa or Khalti. Your confirmation lands straight in your inbox.':
    'उपलब्ध टेबल हेर्नुहोस्, केही ट्यापमै बुक गर्नुहोस्, र eSewa वा Khalti बाट अग्रिम भुक्तानी गरी टेबल पक्का गर्नुहोस्। पुष्टि इमेल तुरुन्तै तपाईंको इनबक्समा आउनेछ।',
  'Live availability': 'उपलब्ध टेबल',
  'eSewa & Khalti deposits': 'eSewa र Khalti अग्रिम भुक्तानी',
  'Instant email confirmation': 'तुरुन्तै इमेल पुष्टि',
  'Find a table': 'टेबल खोज्नुहोस्',
  'All times are in Nepal time (NPT, UTC+5:45).':
    'सबै समय नेपाली समय (NPT, UTC+5:45) मा छ।',
  '{n} guests': '{n} पाहुना',
  'Date & time': 'मिति र समय',
  'Duration': 'अवधि',
  'Guests': 'पाहुना',
  'Area': 'क्षेत्र',
  optional: 'ऐच्छिक',
  'Window, Terrace…': 'झ्याल, टेरेस…',
  'Searching…': 'खोजिँदैछ…',
  'Searching… ': 'खोजिँदैछ… ',
  'Availability': 'उपलब्धता',
  'Checking tables…': 'टेबल जाँचिँदैछ…',
  '{n} tables available': '{n} टेबल उपलब्ध',
  '{n} table available': '{n} टेबल उपलब्ध',
  'Available tables': 'उपलब्ध टेबल',
  'Refresh': 'रिफ्रेस',
  'No tables for this time slot': 'यो समयको लागि टेबल छैन',
  'Try tomorrow evening': 'भोलि साँझ प्रयास गर्नुहोस्',
  'Table': 'टेबल',
  'Main dining room': 'मुख्य डाइनिङ हल',
  'Reserve {name}': '{name} बुक गर्नुहोस्',
  'How it works': 'कसरी काम गर्छ',
  'From craving to confirmed in three steps': 'तीन चरणमा टेबल पक्का गर्नुहोस्',
  'Pick a time and table': 'समय र टेबल रोज्नुहोस्',
  'Search live availability for your party size. We only show tables that are free for your whole window.':
    'आफ्नो पाहुना संख्याका लागि उपलब्ध टेबल खोज्नुहोस्। हामी पूरै समय खाली हुने टेबल मात्र देखाउँछौं।',
  'Hold it with a deposit': 'अग्रिम भुक्तानीले टेबल रोक्नुहोस्',
  'Reserve instantly and pay the per-seat deposit through eSewa or Khalti. Your table is held while you check out.':
    'तुरुन्तै बुक गर्नुहोस् र प्रति पाहुना अग्रिम भुक्तानी eSewa वा Khalti बाट तिर्नुहोस्। भुक्तानी गर्दासम्म टेबल तपाईंका लागि रोकिन्छ।',
  'Get confirmed': 'पुष्टि पाउनुहोस्',
  'Once the gateway verifies your payment, the booking is confirmed and a confirmation email is on its way.':
    'भुक्तानी प्रमाणित भएपछि बुकिङ पक्का हुन्छ र पुष्टि इमेल पठाइन्छ।',
  'Festival events': 'चाडपर्वका कार्यक्रम',
  'Festival set menus and special deposits': 'चाडपर्वका सेट मेनु र विशेष अग्रिम भुक्तानी',
  'Reserve table {name}': 'टेबल {name} बुक गर्नुहोस्',
  'Review your details before we hold the table for you.':
    'टेबल रोक्नु अघि आफ्नो विवरण जाँच्नुहोस्।',
  'Back': 'पछाडि',
  'Holding table…': 'टेबल रोकिँदैछ…',
  'Hold table & continue': 'टेबल रोक्नुहोस् र अगाडि बढ्नुहोस्',
  'When': 'कहिले',
  'Estimated deposit': 'अनुमानित अग्रिम भुक्तानी',
  'Special requests': 'विशेष अनुरोध',
  'Birthday, window seat, allergies…': 'जन्मदिन, झ्यालको सिट, एलर्जी…',
  'Promo code': 'प्रोमो कोड',
  'Enter promo code': 'प्रोमो कोड लेख्नुहोस्',
  'Hold your table for a short window while you pay the deposit.':
    'अग्रिम भुक्तानी नगर्दासम्म टेबल छोटो समयका लागि रोकिन्छ।',
  'for {n} guest': '{n} पाहुनाका लागि',
  'for {n} guests': '{n} पाहुनाका लागि',
  'per seat; confirmed at checkout': 'प्रति सिट; भुक्तानीमा निश्चित हुनेछ',
  'Reserve': 'बुक गर्नुहोस्',
  'My bookings': 'मेरो बुकिङ',
  'Bookings': 'बुकिङहरू',
  'Waitlist': 'पर्खाइ सूची',
  'Day view': 'दैनिक दृश्य',
  'Analytics': 'तथ्यांक',
  'Refunds': 'फिर्ता',
  'Audit log': 'अडिट लग',
  'Promos & events': 'प्रोमो र कार्यक्रम',
  'Sign in': 'साइन इन',
  'Create account': 'खाता बनाउनुहोस्',
  'Sign out': 'साइन आउट',
  'Profile': 'प्रोफाइल',
  'Welcome back': 'फेरि स्वागत छ',
  'Sign in to manage your reservations.': 'आफ्नो बुकिङ हेर्न साइन इन गर्नुहोस्।',
  'Email': 'इमेल',
  'Password': 'पासवर्ड',
  'Signing in…': 'साइन इन हुँदैछ…',
  'New to Mr. Incognito?': 'Mr. Incognito मा नयाँ हुनुहुन्छ?',
  'Create a free account': 'निःशुल्क खाता बनाउनुहोस्',
  'Join Mr. Incognito': 'Mr. Incognito मा सामेल हुनुहोस्',
  'Reserve now,': 'अहिले बुक गर्नुहोस्,',
  'relax later.': 'पछि आराम गर्नुहोस्।',
  'Create a free account to book tables, hold them while you pay the deposit, and keep every reservation in one place.':
    'टेबल बुक गर्न, अग्रिम भुक्तानी नगर्दासम्म रोक्न र सबै बुकिङ एकै ठाउँमा राख्न निःशुल्क खाता बनाउनुहोस्।',
  'Start booking tables': 'टेबल बुक गर्न सुरु गर्नुहोस्',
  'It takes less than a minute. All fields except phone are required.':
    'एक मिनेटभन्दा कम समय लाग्छ। फोनबाहेक सबै फिल्ड आवश्यक छन्।',
  'Create my account': 'मेरो खाता बनाउनुहोस्',
  'Creating account…': 'खाता बनिँदैछ…',
  'Already have an account?': 'पहिले नै खाता छ?',
  'Full name': 'पूरा नाम',
  'Phone': 'फोन',
  'Confirm password': 'पासवर्ड पुष्टि गर्नुहोस्',
  'Save profile': 'प्रोफाइल सुरक्षित गर्नुहोस्',
  'Saving…': 'सुरक्षित हुँदैछ…',
  'Language': 'भाषा',
  'Preferred language': 'रुचाइएको भाषा',
  'English': 'English',
  'Nepali': 'नेपाली',
  'Waitlist entry': 'पर्खाइ सूची प्रविष्टि',
  'Join waitlist': 'पर्खाइ सूचीमा सामेल हुनुहोस्',
  'Party size': 'पाहुना संख्या',
  'Preferred start': 'रुचाइएको सुरु समय',
  'Add to waitlist': 'पर्खाइ सूचीमा थप्नुहोस्',
  'Adding…': 'थपिँदैछ…',
  'No waitlist entries yet.': 'अहिलेसम्म पर्खाइ सूचीमा प्रविष्टि छैन।',
  'Cancel': 'रद्द गर्नुहोस्',
  'Your bookings': 'तपाईंको बुकिङ',
  'Manage upcoming and past reservations.': 'आउँदो र पुरानो बुकिङ हेर्नुहोस्।',
  'No bookings found.': 'कुनै बुकिङ भेटिएन।',
  'Check-in code': 'चेक-इन कोड',
  'Repeat no-show': 'पटक-पटक अनुपस्थित',
  'All': 'सबै',
  'Pending payment': 'भुक्तानी बाँकी',
  'Confirmed': 'पक्का',
  'Completed': 'सम्पन्न',
  'Cancelled': 'रद्द',
  'Expired': 'समाप्त',
  'No-show': 'अनुपस्थित',
  'View details': 'विवरण हेर्नुहोस्',
  'Pay deposit': 'अग्रिम भुक्तानी गर्नुहोस्',
  'Cancel booking': 'बुकिङ रद्द गर्नुहोस्',
  'Pre-order': 'अग्रिम अर्डर',
  'Write a review': 'समीक्षा लेख्नुहोस्',
  'Close': 'बन्द गर्नुहोस्',
  'Review booking': 'बुकिङ समीक्षा',
  'Rate your visit': 'आफ्नो अनुभव मूल्याङ्कन गर्नुहोस्',
  'Submit review': 'समीक्षा पठाउनुहोस्',
  'Submitting…': 'पठाइँदैछ…',
  'Special events': 'विशेष कार्यक्रम',
};

interface LanguageContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function readStoredLanguage(): Language {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'ne' ? 'ne' : 'en';
  } catch {
    return 'en';
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(readStoredLanguage);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, language);
    } catch {
      // ignore storage errors
    }
    document.documentElement.lang = language === 'ne' ? 'ne' : 'en';
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      let text = language === 'ne' ? (NE[key] ?? key) : key;
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          text = text.replaceAll(`{${name}}`, String(value));
        }
      }
      return text;
    },
    [language],
  );

  const value = useMemo(
    () => ({ language, setLanguage, t }),
    [language, setLanguage, t],
  );

  return (
    <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
  );
}

export function useI18n(): LanguageContextValue {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('useI18n must be used inside LanguageProvider');
  return context;
}

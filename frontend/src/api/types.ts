export type Role = 'CUSTOMER' | 'STAFF' | 'ADMIN';

export type BookingStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'COMPLETED'
  | 'NO_SHOW';

export type PaymentProvider = 'ESEWA' | 'KHALTI';

export type PaymentStatus =
  | 'INITIATED'
  | 'COMPLETED'
  | 'FAILED'
  | 'EXPIRED'
  | 'CANCELLED';

export type RefundStatus = 'NONE' | 'PENDING' | 'NOT_ELIGIBLE' | 'REFUNDED';

export type RefundStatusFilter = 'PENDING' | 'REFUNDED' | 'NOT_ELIGIBLE' | 'ALL';

export type WaitlistStatus =
  | 'WAITING'
  | 'NOTIFIED'
  | 'SEATED'
  | 'CANCELLED'
  | 'EXPIRED';

export type BookingSource = 'ONLINE' | 'WALK_IN' | 'PHONE';

export interface Branch {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MenuItem {
  id: string;
  branchId: string;
  name: string;
  description: string | null;
  category: string;
  pricePaisa: number;
  isAvailable: boolean;
  isActive: boolean;
  imageKey: string | null;
  imageUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WaitlistEntry {
  id: string;
  branchId: string;
  branch?: { id: string; name: string };
  customerId: string | null;
  customer?: { id: string; name: string; email: string; phone: string | null } | null;
  guestName: string | null;
  guestPhone: string | null;
  guestEmail: string | null;
  partySize: number;
  startsAt: string;
  endsAt: string;
  status: WaitlistStatus;
  notifiedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: Role;
  branchId?: string | null;
  isActive: boolean;
  preferredLanguage?: 'en' | 'ne';
  imageKey?: string | null;
  imageUrl?: string | null;
  noShowCount?: number;
  repeatNoShow?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface Page<T> {
  data: T[];
  meta: PaginationMeta;
}

export interface Table {
  id: string;
  branchId?: string;
  name: string;
  capacity: number;
  area: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AvailabilityResponse {
  startsAt: string;
  endsAt: string;
  partySize: number;
  area: string | null;
  branchId?: string;
  tables: Table[];
  assignment: Table[] | null;
}

export interface BookingTableSummary {
  id: string;
  name: string;
  capacity: number;
  area: string | null;
  branchId?: string;
}

export interface BookingItem {
  id: string;
  menuItemId: string;
  quantity: number;
  unitPricePaisa: number;
  notes: string | null;
  menuItem: { id: string; name: string; category: string; pricePaisa: number };
}

export interface BookingReview {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
}

export interface Booking {
  id: string;
  customerId: string | null;
  customer: {
    id: string;
    name: string;
    email: string;
    phone?: string | null;
    noShowCount?: number;
    preferredLanguage?: string;
  } | null;
  source?: BookingSource;
  guestName?: string | null;
  guestPhone?: string | null;
  guestEmail?: string | null;
  tableId: string;
  table: BookingTableSummary;
  joinedTables?: { table: BookingTableSummary }[];
  items?: BookingItem[];
  review?: BookingReview | null;
  startsAt: string;
  endsAt: string;
  partySize: number;
  status: BookingStatus;
  depositAmountPaisa: number;
  discountAmountPaisa?: number;
  promoCode?: { id: string; code: string; discountPercent: number } | null;
  specialEvent?: { id: string; name: string; startDate: string; endDate: string } | null;
  checkInCode?: string | null;
  language?: 'en' | 'ne';
  depositForfeitedAt?: string | null;
  noShowAt?: string | null;
  paymentDueAt: string | null;
  notes: string | null;
  checkedInAt?: string | null;
  seatedAt?: string | null;
  cancelledAt: string | null;
  cancelledById: string | null;
  cancellationReason: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  payments: BookingPaymentSummary[];
}

export interface BookingPaymentSummary {
  id: string;
  provider: PaymentProvider;
  status: PaymentStatus;
  amountPaisa: number;
  refundStatus: RefundStatus;
  refundAmountPaisa: number | null;
  refundReference: string | null;
  refundNote: string | null;
  refundedAt: string | null;
  createdAt: string;
  verifiedAt: string | null;
}

export interface PaymentBookingSummary {
  id: string;
  customerId: string;
  status: BookingStatus;
  startsAt: string;
  endsAt: string;
  depositAmountPaisa: number;
  paymentDueAt: string | null;
  table: { id: string; name: string };
}

export interface Payment {
  id: string;
  bookingId: string;
  provider: PaymentProvider;
  status: PaymentStatus;
  amountPaisa: number;
  providerRef: string | null;
  providerPaymentUrl: string | null;
  providerTransactionId: string | null;
  expiresAt: string | null;
  failureReason: string | null;
  verifiedAt: string | null;
  refundStatus: RefundStatus;
  refundAmountPaisa: number | null;
  refundReference: string | null;
  refundNote: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
  booking: PaymentBookingSummary;
}

export interface RefundQueueItem {
  id: string;
  bookingId: string;
  provider: PaymentProvider;
  status: PaymentStatus;
  amountPaisa: number;
  providerTransactionId: string | null;
  refundStatus: RefundStatus;
  refundAmountPaisa: number | null;
  refundReference: string | null;
  refundNote: string | null;
  refundedAt: string | null;
  refundedBy: { id: string; name: string } | null;
  createdAt: string;
  booking: {
    id: string;
    status: BookingStatus;
    startsAt: string;
    cancelledAt: string | null;
    cancellationReason: string | null;
    customer: { id: string; name: string; email: string; phone: string | null };
    table: { id: string; name: string };
  };
}

export interface PaymentNextAction {
  method: 'GET' | 'POST';
  url: string;
  fields?: Record<string, string>;
}

export interface InitiatePaymentResponse extends Payment {
  nextAction: PaymentNextAction;
}

export interface AnalyticsDailyPoint {
  date: string;
  bookings: number;
  completed: number;
  noShow: number;
  cancelled: number;
  revenuePaisa: number;
}

export interface AnalyticsSummary {
  branchId: string;
  from: string;
  to: string;
  totalBookings: number;
  confirmedBookings: number;
  completedBookings: number;
  cancelledBookings: number;
  expiredBookings: number;
  noShowBookings: number;
  noShowRate: number;
  occupancyRate: number;
  bookedTableMinutes: number;
  openTableMinutes: number;
  paidPaisa: number;
  refundedPaisa: number;
  netRevenuePaisa: number;
  averageRating: number | null;
  reviewCount: number;
  waitlistJoined: number;
  waitlistNotified: number;
  waitlistSeated: number;
  daily: AnalyticsDailyPoint[];
}

export interface DayWindow {
  date: string;
  isClosed: boolean;
  openMinute: number | null;
  closeMinute: number | null;
  label: string;
  holidayName: string | null;
}

export interface DayTableTimeline {
  id: string;
  name: string;
  capacity: number;
  area: string | null;
  bookings: Booking[];
}

export interface DayViewResponse {
  date: string;
  branchId: string;
  timezone: string;
  window: DayWindow;
  tables: DayTableTimeline[];
}

export interface PromoCode {
  id: string;
  code: string;
  description: string | null;
  discountPercent: number;
  maxUses: number | null;
  usedCount: number;
  validUntil: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SpecialEventMenuItem {
  menuItem: {
    id: string;
    name: string;
    description: string | null;
    category: string;
    pricePaisa: number;
    isAvailable: boolean;
  };
}

export interface SpecialEvent {
  id: string;
  branchId: string | null;
  branch?: { id: string; name: string } | null;
  name: string;
  description: string | null;
  startDate: string;
  endDate: string;
  depositPerSeatPaisa: number | null;
  isActive: boolean;
  menuItems: SpecialEventMenuItem[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  actor: { id: string; name: string; email: string; role: Role } | null;
  action: 'BOOKING_CANCELLED' | 'BOOKING_RESCHEDULED' | 'REFUND_COMPLETED' | 'BOOKING_NO_SHOW';
  entityType: string;
  entityId: string;
  bookingId: string | null;
  branchId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  actorName?: string;
  booking?: {
    id: string;
    status: BookingStatus;
    startsAt: string;
    endsAt: string;
    partySize: number;
    table: { id: string; name: string; branchId: string };
  } | null;
}

export interface ApiErrorBody {
  statusCode: number;
  error?: string;
  code?: string;
  message: string | string[];
  path?: string;
  timestamp?: string;
  requestId?: string;
}

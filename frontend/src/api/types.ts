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

export interface User {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: Role;
  isActive: boolean;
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
  tables: Table[];
}

export interface Booking {
  id: string;
  customerId: string;
  customer: { id: string; name: string; email: string };
  tableId: string;
  table: { id: string; name: string; capacity: number; area: string | null };
  startsAt: string;
  endsAt: string;
  partySize: number;
  status: BookingStatus;
  depositAmountPaisa: number;
  paymentDueAt: string | null;
  notes: string | null;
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

export interface ApiErrorBody {
  statusCode: number;
  error?: string;
  code?: string;
  message: string | string[];
  path?: string;
  timestamp?: string;
  requestId?: string;
}

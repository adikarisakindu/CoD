import type { DemoUser } from "./domain";

export type {
  Case,
  CaseCategory,
  CaseState,
  CheckoutLinkSummary,
  Complaint,
  ComplaintAppeal,
  ComplaintDetail,
  ComplaintEvent,
  ComplaintEvidence,
  ComplaintMessage,
  DemoUser,
  NotificationItem,
  Order,
  OrderAddress,
  OrderEvent,
  OrderState,
  Payout,
  PayoutStatus,
  PayoutSummary,
  ProductSummary,
  Review,
  ReviewData,
  ReviewQueueItem,
  ReviewReport,
  Role
} from "./domain";

export { emptyPayoutSummary } from "./domain";

export const demoUsers: DemoUser[] = [
  {
    id: "demo-owner",
    name: "Kavindu Senanayake",
    initials: "KS",
    role: "merchant",
    email: "owner@kavindu.demo",
    description: "Store owner · orders, delivery recovery and catalogue",
    store: "Kavindu Stores"
  },
  {
    id: "demo-finance",
    name: "Madhavi Perera",
    initials: "MP",
    role: "finance",
    email: "finance@kavindu.demo",
    description: "Finance staff · payout imports and reconciliation",
    store: "Kavindu Stores"
  },
  {
    id: "demo-buyer",
    name: "Nadeesha Perera",
    initials: "NP",
    role: "buyer",
    email: "buyer@demo.local",
    description: "Buyer · orders, delivery responses and saved addresses"
  },
  {
    id: "demo-admin",
    name: "Asha Mahendran",
    initials: "AM",
    role: "admin",
    email: "admin@codmaster.demo",
    description: "Platform admin · assigned case review and moderation"
  }
];

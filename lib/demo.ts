import type { DemoUser } from "./domain";

export type {
  Case,
  CaseCategory,
  CaseState,
  CheckoutLinkSummary,
  DemoUser,
  Order,
  OrderAddress,
  OrderState,
  Payout,
  PayoutStatus,
  ProductSummary,
  Role
} from "./domain";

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

export const currency = (value: number) =>
  `LKR ${value.toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

export const statusClass = (status: string) => {
  if (["DELIVERED", "MATCHED", "APPROVED", "RESOLVED"].includes(status)) return "green";
  if (["ATTEMPT_FAILED", "SHORT", "REVIEW", "AWAITING_BUYER"].includes(status)) return "amber";
  if (["RETURNED", "UNMATCHED", "APPEALED", "DUPLICATE"].includes(status)) return "red";
  return "blue";
};

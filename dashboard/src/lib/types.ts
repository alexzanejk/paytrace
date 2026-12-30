import type { DeviceInfo } from "@/lib/deviceHealth";
import { PAYMENT_TYPE } from "@/lib/words";

export const PROVIDERS = ["bkash", "nagad", "rocket", "upay"] as const;
export type Provider = (typeof PROVIDERS)[number];

export const PROVIDER_LABEL: Record<string, string> = {
  bkash: "bKash",
  nagad: "Nagad",
  rocket: "Rocket",
  upay: "Upay",
  usdt_bep20: "USDT (BEP20)",
  usdt_trc20: "USDT (TRC20)",
};

/** Plain words for each kind of SMS, from lib/words.ts (one place for every page). */
export const TYPE_LABEL: Record<string, string> = Object.fromEntries(Object.entries(PAYMENT_TYPE).map(([k, v]) => [k, v.label]));

export interface Payment {
  id: string;
  provider: string;
  txn_type: string;
  trx_id: string;
  amount: number;
  fee: number;
  commission: number;
  balance: number | null;
  counterparty: string | null;
  occurred_at: string | null;
  received_at: string;
  status: string;
  review_reason: string | null;
  raw_message: string;
  balance_delta: number | null;
  chain_status: string | null;
  device_id: string | null;
  /** Which SIM the SMS arrived on: 0 = SIM 1, 1 = SIM 2, null = the app did not say (older build). */
  sim_slot?: number | null;
  /** The agent number the money arrived at (computed by the database, migration 144; selected on the Payout page only). */
  agent_number?: string | null;
  /** Owner override for payout eligibility on a payment ignored as "not one of this phone's wallets"
   *  (migration 130). Changes nothing else about the payment. */
  payout_override?: boolean;
  payout_override_note?: string | null;
  payout_override_by?: string | null;
  payout_override_at?: string | null;
}

export interface Order {
  id: string;
  order_no: string;
  customer_name: string | null;
  customer_phone: string | null;
  expected_amount: number;
  status: string;
  expires_at: string;
  created_at: string;
  claimed_trx_id: string | null;
  claimed_provider: string | null;
  kind: "manual" | "deposit";
  merchant_order_id: string | null;
  provider: string | null;
  wallet_number: string | null;
  wallet_method: "send_money" | "cash_out" | null;
  api_key_id: string | null;
}

/** The number a phone receives one provider's payments on, shown to customers on the pay page. */
export interface DeviceWallet {
  id: string;
  /** null = a deposit number no phone reads (migration 135): shown only on the sites that tick it. */
  device_id: string | null;
  provider: string;
  wallet_number: string;
  method: "send_money" | "cash_out";
  enabled: boolean;
  wallet_group: string;
}

export interface WalletGroup {
  name: string;
  enabled: boolean;
}

export interface Device {
  id: string;
  pair_code: string;
  name: string;
  status: string;
  created_at: string;
  approved_at: string | null;
  last_seen_at: string | null;
  info: DeviceInfo | null;
  /** The Earnings card in this phone's own app (partner commission). */
  show_earnings?: boolean;
  /** The wallet group new numbers on this phone start in (a partner's code, or main). */
  default_group?: string;
  /** What the dashboard may ask this phone to do. Balance checks default to allowed, sending money to not allowed. */
  allow_balance?: boolean;
  allow_cashin?: boolean;
  /** The phone app may show its Personal accounts section (migration 065; off by default). */
  allow_personal?: boolean;
  /** The touch freeze during dashboard tasks (migration 110; off by default). */
  allow_shield?: boolean;
  /** Where this partner's commission is paid (migration 068); saved only by the owner on the dashboard. */
  commission_number?: string | null;
}

export interface EventRow {
  id: number;
  at: string;
  kind: string;
  provider: string | null;
  detail: unknown;
}

export interface Totals {
  day: string;
  provider: string;
  txn_type: string;
  n: number;
  amount: number;
  fee: number;
  commission: number;
}

export interface Settings {
  enabled_providers: string[];
  order_expiry_minutes: number;
}

export interface DeviceBalance {
  device_id: string;
  provider: string;
  balance: number;
  at: string;
}

/** The newest balance per phone, wallet type AND SIM (view device_sim_balances): two wallets of the same kind on one phone. */
export interface DeviceSimBalance extends DeviceBalance {
  sim_slot: number | null;
}

export interface ProviderBalance {
  provider: string;
  device_id: string | null;
  balance: number;
  at: string;
}

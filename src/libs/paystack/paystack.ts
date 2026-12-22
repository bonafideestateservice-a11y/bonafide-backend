import axios, { AxiosRequestConfig, Method } from "axios";
import { CreateTransactionParams, PaymentMetadata } from "../../types/paystack";

type PaystackResponse<T> = {
  status: boolean;
  message?: string;
  data: T;
};

type PaystackTransactionSession = {
  reference: string;
  authorization_url: string;
  access_code: string;
};

type PaystackCustomer = {
  customer_code: string;
};

async function paystackRequest<T>(
  method: Method,
  path: string,
  data?: Record<string, unknown>,
  params?: Record<string, unknown>,
): Promise<T> {
  const config: AxiosRequestConfig = {
    method,
    url: `https://api.paystack.co${path}`,
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY || ""}`,
      "Content-Type": "application/json",
    },
    ...(data ? { data } : {}),
    ...(params ? { params } : {}),
  };
  const response = await axios.request<PaystackResponse<T>>(config).catch((error) => {
    // Keep Paystack's own reason (e.g. "Invalid key") instead of Axios's "status code 401".
    if (!axios.isAxiosError(error) || !error.response) throw error;

    const reason = (error.response.data as { message?: string } | undefined)?.message;

    throw new Error(
      `Paystack ${method} ${path} failed (${error.response.status})${reason ? `: ${reason}` : ""}`,
    );
  });

  if (!response.data.status) {
    throw new Error(response.data.message || "Paystack request failed");
  }

  return response.data.data;
}

/**
 * The amount in kobo and currency Paystack charges for a Nigerian verification plan.
 */
export function paystackPriceOf(plan: { priceNgnKobo: number }) {
  return { amount: plan.priceNgnKobo, currency: "NGN" };
}

/**
 * After paying, Paystack sends the customer to the backend's callback, which redirects them to
 * the frontend's success or failure page. Without SERVER_URL, Paystack falls back to the
 * callback URL set in its dashboard.
 */
const callbackUrl = () => {
  const serverUrl = process.env.SERVER_URL?.replace(/\/+$/, "");

  return serverUrl ? { callback_url: `${serverUrl}/api/v1/webhook/paystack/callback` } : {};
};

export async function createPaystackSession(params: CreateTransactionParams) {
  if (!params.email || !params.amount || !params.customer) {
    throw new Error("Please provide a valid customer email, amount to charge, and customer");
  }

  const description = `Paystack transaction by user ${params.userId}`;

  const metadata: PaymentMetadata = {
    userId: params.userId,
    verificationRequestId: params.verificationRequestId,
    transactionId: params.transactionId,
    description,
  };

  return paystackRequest<PaystackTransactionSession>("POST", "/transaction/initialize", {
    email: params.email,
    customer: params.customer,
    amount: params.amount,
    ...(params.plan ? { plan: params.plan } : {}),
    channels: ["card"],
    ...callbackUrl(),
    currency: params.currency,
    metadata,
  });
}

/**
 * A one-off Paystack checkout (no plan, no customer record), e.g. a property payment.
 * `channels` limits the checkout to card or bank transfer.
 */
export async function createPaystackCheckout(params: {
  email: string;
  amount: number;
  currency: string;
  channels: Array<"card" | "bank_transfer">;
  metadata: Record<string, unknown>;
}) {
  return paystackRequest<PaystackTransactionSession>("POST", "/transaction/initialize", {
    ...params,
    ...callbackUrl(),
  });
}

export async function verifyPaystackTransaction(reference: string) {
  const data = await paystackRequest<{
    status: string;
    amount: number;
    metadata: PaymentMetadata;
  }>("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
  const { status, amount, metadata } = data;

  return { status, amount, metadata };
}

export async function createPaystackRefund(
  transactionId: string,
  amount?: number,
  currency?: string,
) {
  return paystackRequest("POST", "/refund", {
    transaction: transactionId,
    ...(amount ? { amount } : {}),
    ...(currency ? { currency } : {}),
  });
}

export async function retryPaystackRefund(
  refundId: number,
  bankDetails: { accountNumber: string; bankId: string; currency?: string },
) {
  return paystackRequest("POST", "/refund/retry_with_customer_details", {
    refund: refundId,
    refund_account_details: {
      currency: bankDetails.currency || "NGN",
      account_number: bankDetails.accountNumber,
      bank_id: bankDetails.bankId,
    },
  });
}

export async function getPaystackBanks(country = "nigeria") {
  return paystackRequest("GET", "/bank", undefined, { country });
}

export async function resolvePaystackAccount(accountNumber: string, bankCode: string) {
  return paystackRequest("GET", "/bank/resolve", undefined, {
    account_number: accountNumber,
    bank_code: bankCode,
  });
}

export async function createPaystackCustomer(email: string) {
  return paystackRequest<PaystackCustomer>("POST", "/customer", { email });
}

export type PaystackPlanInterval = "weekly" | "monthly" | "quarterly";

export type PaystackPlan = {
  plan_code: string;
  description?: string | null;
  amount?: number | string;
  currency?: string;
  interval?: string;
};

export async function listPaystackPlans(page = 1, perPage = 100) {
  return paystackRequest<PaystackPlan[]>("GET", "/plan", undefined, { page, perPage });
}

export async function createPaystackPlan(plan: {
  name: string;
  amount: number;
  interval: string;
  currency: string;
  description: string;
}) {
  return paystackRequest<PaystackPlan>("POST", "/plan", {
    ...plan,
    send_invoices: false,
    send_sms: false,
  });
}

export interface SyncPaystackPlanParams {
  name: string;
  amount: number;
  interval: PaystackPlanInterval;
  description: string;
}

export interface SyncedPaystackPlan {
  planCode: string;
}

async function findPaystackPlanByDescription(description: string): Promise<PaystackPlan | null> {
  for (let page = 1; ; page += 1) {
    const plans = await listPaystackPlans(page, 100);
    const plan = plans.find((candidate) => candidate.description === description);

    if (plan) return plan;

    if (plans.length < 100) return null;
  }
}

function assertPaystackPlanMatches(plan: PaystackPlan, params: SyncPaystackPlanParams) {
  if (
    !plan.plan_code ||
    plan.description !== params.description ||
    Number(plan.amount) !== params.amount ||
    plan.currency?.toUpperCase() !== "NGN" ||
    plan.interval?.toLowerCase() !== params.interval
  ) {
    throw new Error(`Paystack Plan ${plan.plan_code} does not match local price version`);
  }
}

export async function syncPaystackPlan(
  params: SyncPaystackPlanParams,
): Promise<SyncedPaystackPlan> {
  if (!Number.isSafeInteger(params.amount) || params.amount <= 0) {
    throw new Error("Paystack Plan amount must be a positive safe integer");
  }

  if (!params.description) throw new Error("Paystack Plan marker is required");

  const existing = await findPaystackPlanByDescription(params.description);

  if (existing) {
    assertPaystackPlanMatches(existing, params);

    return { planCode: existing.plan_code };
  }

  const created = await createPaystackPlan({
    name: params.name,
    amount: params.amount,
    interval: params.interval,
    currency: "NGN",
    description: params.description,
  });

  if (
    created.amount === undefined ||
    created.currency === undefined ||
    created.interval === undefined
  ) {
    const createdPlan = await findPaystackPlanByDescription(params.description);

    if (!createdPlan) {
      throw new Error("Paystack Plan was created but could not be verified");
    }

    assertPaystackPlanMatches(createdPlan, params);

    return { planCode: createdPlan.plan_code };
  }

  assertPaystackPlanMatches(created, params);

  return { planCode: created.plan_code };
}

export async function listPaystackSubscriptions(customer: string) {
  const subscriptions = await paystackRequest<Array<{ status: string }>>(
    "GET",
    "/subscription",
    undefined,
    { customer },
  );

  return subscriptions.filter(
    (subscription: { status: string }) =>
      subscription.status === "active" || subscription.status === "non-renewing",
  );
}

export async function createPaystackSubscription(
  customer: string,
  plan: string,
  authorization?: string,
  start_date?: string,
) {
  return paystackRequest("POST", "/subscription", {
    customer,
    plan,
    authorization,
    start_date,
  });
}

export async function cancelPaystackSubscription(code: string, token: string) {
  await paystackRequest("POST", "/subscription/disable", { code, token });
}

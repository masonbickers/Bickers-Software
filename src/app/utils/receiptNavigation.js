// Shared presentation and deep-link rules. Authorization remains in the receipt service.
export const RECEIPT_WORKSPACE_UPDATED_EVENT = "bickers:receipt-workspace-updated";
const rows = (value) => Object.values(value || {});
const cleanId = (value) => /^[A-Za-z0-9_.-]{1,180}$/.test(String(value || "")) ? String(value) : "";

export function receiptNotificationPaths({ receiptId, transactionId, finance = false } = {}) {
  const params = new URLSearchParams();
  if (cleanId(receiptId)) params.set("receiptId", cleanId(receiptId));
  if (cleanId(transactionId)) params.set("transactionId", cleanId(transactionId));
  if (finance) params.set("workspace", "finance");
  const mobile = params.toString();
  return { deepLink: `/(protected)/receipts${mobile ? `?${mobile}` : ""}`, webPath: `/receipts${params.size ? `?${params}` : ""}` };
}

export function receiptNavigation(search = "") {
  const params = typeof search?.get === "function" ? search : new URLSearchParams(search);
  return { receiptId: cleanId(params.get("receiptId")), transactionId: cleanId(params.get("transactionId")), finance: params.get("workspace") === "finance" };
}

export function receiptStaffQueues(workspace = {}, actor = {}) {
  const own = rows(workspace.receipts).filter((receipt) => actor.personId && receipt.ownerPersonId === actor.personId);
  const needsAction = own.filter((receipt) => receipt.reviewState === "needs_action");
  const ownIds = new Set(own.map((receipt) => receipt.id));
  const requests = rows(workspace.transactions).filter((row) => row.request?.personId === actor.personId && actor.personId && !row.request.resolvedAt && !row.request.respondedAt && !row.responseReceiptId && !ownIds.has(row.receiptId));
  return { own, needsAction, requests, sent: own.filter((receipt) => receipt.reviewState !== "needs_action"), count: needsAction.length + requests.length };
}

export function receiptNavigationTarget(snapshot, target = {}) {
  const workspace = snapshot?.workspace || {}, actor = snapshot?.actor || {};
  const transaction = workspace.transactions?.[target.transactionId];
  const receipt = workspace.receipts?.[target.receiptId || transaction?.receiptId || transaction?.responseReceiptId];
  if (actor.finance && (target.finance || (receipt && receipt.ownerPersonId !== actor.personId))) {
    return { mode: "finance", tab: transaction || receipt?.transactionId ? "transactions" : receipt ? "receipts" : "transactions", transactionId: transaction?.id || receipt?.transactionId || "", receiptId: receipt?.id || "" };
  }
  const queues = receiptStaffQueues(workspace, actor);
  if (receipt && queues.own.some((row) => row.id === receipt.id)) return { mode: "mine", tab: receipt.reviewState === "needs_action" ? "needs_action" : "sent", receiptId: receipt.id, correct: receipt.reviewState === "needs_action" };
  if (transaction && queues.requests.some((row) => row.id === transaction.id)) return { mode: "mine", tab: "to_send", transactionId: transaction.id, request: true };
  return { mode: "mine", tab: queues.count ? "needs_action" : "to_send", unavailable: Boolean(target.receiptId || target.transactionId) };
}

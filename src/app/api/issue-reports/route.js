import { adminCreateDocument, adminListDocuments, adminPatchDocument, adminReadDocumentWithMetadata } from "@/app/api/_firebaseAdminRest";
import { jsonError, requireActiveUserFromRequest } from "@/app/api/admin/_lib";
import { canManageIssue, canReadIssue, validateIssue, validateIssueUpdate } from "@/app/utils/issueReports";

export const runtime = "nodejs";
const COLLECTION = "issueReports";

export async function GET(request) {
  try {
    const active = await requireActiveUserFromRequest(request);
    if (active.error) return active.error;
    const id = new URL(request.url).searchParams.get("id");
    if (id && !/^[a-zA-Z0-9_-]{1,180}$/.test(id)) return jsonError("Invalid report ID.");
    const document = id ? await adminReadDocumentWithMetadata(COLLECTION, id) : null;
    const documents = id ? (document ? [{ id, data: document.data }] : []) : await adminListDocuments(COLLECTION);
    const reports = documents.filter(({ data }) => canReadIssue(active.userData, active.verifiedUser.uid, data))
      .map(({ id, data }) => ({ ...data, id, canManage: canManageIssue(active.userData, data) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Response.json({ reports }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Issue reports read failed", error);
    return jsonError("Could not load issue reports. Please try again.", 500);
  }
}

export async function POST(request) {
  try {
    const active = await requireActiveUserFromRequest(request);
    if (active.error) return active.error;
    let input;
    try { input = validateIssue(await request.json()); } catch (error) { return jsonError(error.message); }
    const now = new Date().toISOString();
    const report = {
      ...input, companyId: active.userData.companyId || "", reporterUid: active.verifiedUser.uid,
      reporterName: active.userData.name || active.verifiedUser.email || "User",
      status: "open", resolutionNote: "", createdAt: now, updatedAt: now,
      history: [{ status: "open", note: "Report submitted", at: now, actor: active.verifiedUser.uid }],
    };
    const document = await adminCreateDocument(COLLECTION, report);
    return Response.json({ id: document.name.split("/").pop() }, { status: 201 });
  } catch (error) {
    console.error("Issue report create failed", error);
    return jsonError("Your report could not be saved. Please try again.", 500);
  }
}

export async function PATCH(request) {
  try {
    const active = await requireActiveUserFromRequest(request);
    if (active.error) return active.error;
    let input, patch;
    try {
      input = await request.json(); patch = validateIssueUpdate(input);
      if (!/^[a-zA-Z0-9_-]{1,180}$/.test(input.id)) throw new Error("Invalid report ID.");
    } catch (error) { return jsonError(error.message); }
    const document = await adminReadDocumentWithMetadata(COLLECTION, input.id);
    if (!document || !canManageIssue(active.userData, document.data)) return jsonError("Issue report not found or access denied.", 403);
    const now = new Date().toISOString();
    await adminPatchDocument(COLLECTION, input.id, {
      ...patch, updatedAt: now,
      history: [...(document.data.history || []), { status: patch.status, note: patch.resolutionNote, at: now, actor: active.verifiedUser.uid }].slice(-100),
    }, { preconditionUpdateTime: document.updateTime });
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Issue report update failed", error);
    return jsonError("Could not update the report. Refresh the list and try again.", 500);
  }
}

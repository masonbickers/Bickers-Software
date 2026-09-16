export const ISSUE_STATUSES = { open: "Open", in_progress: "In progress", resolved: "Resolved" };
const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";

export function canManageIssue(user, issue) {
  return user?.role === "platformAdmin" || (user?.role === "admin" && !!user.companyId && user.companyId === issue.companyId);
}
export function canReadIssue(user, uid, issue) {
  return canManageIssue(user, issue) || (!!uid && issue.reporterUid === uid && !!user.companyId && user.companyId === issue.companyId);
}
export function validateIssue(input = {}) {
  const description = text(input.description, 4000);
  const path = text(input.path, 1000);
  if (description.length < 10) throw new Error("Please describe the issue in at least 10 characters.");
  if (!/^\/(?!\/)[a-zA-Z0-9/_-]*$/.test(path)) throw new Error("The page address is invalid.");
  const target = input.target;
  if (!target || !text(target.selector, 2000)) throw new Error("Mark the problem area on the page first.");
  const number = (value, max) => Number.isFinite(value) ? Math.max(0, Math.min(value, max)) : 0;
  return {
    description, path, pageTitle: text(input.pageTitle, 200),
    target: {
      selector: text(target.selector, 2000), label: text(target.label, 160),
      x: number(target.x, 100000), y: number(target.y, 100000),
      width: number(target.width, 10000), height: number(target.height, 10000),
    },
    viewport: { width: number(input.viewport?.width, 10000), height: number(input.viewport?.height, 10000) },
  };
}
export function validateIssueUpdate(input = {}) {
  if (!Object.hasOwn(ISSUE_STATUSES, input.status)) throw new Error("Choose a valid issue status.");
  return { status: input.status, resolutionNote: text(input.resolutionNote, 2000) };
}

// Store a structural location, never input values or surrounding page content.
export function captureIssueTarget(element) {
  const parts = [];
  for (let node = element; node && node !== document.body; node = node.parentElement) {
    if (node.id) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
    const siblings = Array.from(node.parentElement?.children || []).filter(sibling => sibling.tagName === node.tagName);
    parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(node) + 1})`);
  }
  const rect = element.getBoundingClientRect();
  return {
    selector: parts.join(" > "),
    label: (element.getAttribute("aria-label") || element.getAttribute("name") || element.tagName.toLowerCase()).slice(0, 160),
    x: Math.round(rect.left + window.scrollX), y: Math.round(rect.top + window.scrollY),
    width: Math.round(rect.width), height: Math.round(rect.height),
  };
}

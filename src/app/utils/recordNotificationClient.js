export async function sendRecordNotification({ user, event, recordId, eventId = "" } = {}) {
  if (!user?.getIdToken || !event || !recordId) return { skipped: true };
  const token = await user.getIdToken();
  const response = await fetch("/api/notifications", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ event, recordId, eventId }),
    keepalive: true,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || "Could not create notifications.");
  return data;
}

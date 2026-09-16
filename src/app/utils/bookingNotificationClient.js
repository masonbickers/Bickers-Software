export async function sendBookingNotification({ user, bookingId, event = "updated" } = {}) {
  if (!user?.getIdToken || !bookingId) return { skipped: true };
  const token = await user.getIdToken();
  const response = await fetch("/api/notifications", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId, event }),
    keepalive: true,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || "Could not create booking notifications.");
  return data;
}

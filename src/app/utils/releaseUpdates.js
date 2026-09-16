// Add each release here: the first entry drives the popup and inbox notification.
// Keep older entries so users can reopen their previous update notifications.
export const RELEASE_UPDATES = Object.freeze([
  {
    id: "2026-09-16-operations-update",
    publishedAt: "2026-09-16T14:03:00.000Z",
    title: "Latest Bickers updates",
    paragraphs: [
      "We’ve updated the booking diary, job progress and maintenance reminders to make day-to-day work easier to follow.",
      "Use the notification bell to catch up on updates. If something isn’t working, use Report issue to mark the problem and send us the details.",
      "You can still use Record completed inspections to upload certificates and add paperwork to an existing inspection without creating a duplicate.",
    ],
  },
]);
export const CURRENT_RELEASE_UPDATE = RELEASE_UPDATES[0];
export const OPEN_RELEASE_UPDATE_EVENT = "bickers:open-release-update";

export function releaseNotificationForUser(uid, release = CURRENT_RELEASE_UPDATE) {
  return {
    id: `release_${release.id}_${uid}`,
    uid,
    type: "system_update",
    category: "updates",
    title: release.title,
    body: release.paragraphs.join("\n\n"),
    createdAt: release.publishedAt,
    severity: "info",
    actorName: "Bickers System",
    href: "/home",
    data: { releaseId: release.id },
  };
}

export function mergeReleaseNotification(notifications, release) {
  if (!release || notifications.some((item) => item.id === release.id)) return notifications;
  return [...notifications, release];
}

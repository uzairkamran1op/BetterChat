import type { AdminAnnouncement, AnnouncementReceipt } from '../types/admin';

/**
 * Pure helper determining which sent announcements are eligible for a recipient
 * and have NOT yet been permanently marked as seen.
 * Used by both client delivery listener and automated tests.
 */
export function selectPendingAnnouncementsForUser(params: {
  uid: string;
  announcements: AdminAnnouncement[];
  receiptsByAnnouncementId: Record<string, AnnouncementReceipt | undefined>;
  userGroupIds?: string[];
  nowMs?: number;
}): AdminAnnouncement[] {
  const { uid, announcements, receiptsByAnnouncementId, userGroupIds = [], nowMs = Date.now() } = params;
  if (!uid) return [];
  const groupSet = new Set(userGroupIds);

  return announcements
    .filter((ann) => {
      if (ann.status !== 'sent') return false;
      // Respect scheduled timestamp if set
      if (ann.scheduledFor && typeof ann.scheduledFor.toMillis === 'function') {
        if (ann.scheduledFor.toMillis() > nowMs) return false;
      }
      // Permanent one-time seen guard across restarts & multiple devices
      const receipt = receiptsByAnnouncementId[ann.id];
      if (receipt?.status === 'seen') return false;

      // Audience targeting
      if (ann.audience === 'everyone') return true;
      if (ann.audience === 'selected_users') {
        return Array.isArray(ann.targetUids) && ann.targetUids.includes(uid);
      }
      if (ann.audience === 'selected_groups') {
        if (Array.isArray(ann.targetUids) && ann.targetUids.includes(uid)) return true;
        if (Array.isArray(ann.targetGroupIds)) {
          return ann.targetGroupIds.some((gid) => groupSet.has(gid));
        }
        return false;
      }
      return false;
    })
    .sort((a, b) => {
      const aMs = a.sentAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0;
      const bMs = b.sentAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0;
      return aMs - bMs; // Deliver oldest unseen first
    });
}

/**
 * Pure helper computing delivered, seen, and pending counts for an announcement.
 */
export function computeAnnouncementDeliveryStats(params: {
  announcement: AdminAnnouncement;
  receipts: AnnouncementReceipt[];
  totalEligibleUsers: number;
}): { delivered: number; seen: number; pending: number; totalTarget: number } {
  const { announcement, receipts, totalEligibleUsers } = params;
  const relevant = receipts.filter((r) => r.announcementId === announcement.id);
  const seenSet = new Set(relevant.filter((r) => r.status === 'seen').map((r) => r.uid));
  const deliveredSet = new Set(relevant.map((r) => r.uid));

  const targetCount =
    announcement.audience === 'everyone'
      ? Math.max(announcement.recipientCount || 0, totalEligibleUsers, deliveredSet.size)
      : Math.max(announcement.recipientCount || 0, announcement.targetUids?.length || 0, deliveredSet.size);

  const seen = seenSet.size;
  const delivered = deliveredSet.size;
  const pending = Math.max(0, targetCount - seen);
  return { delivered, seen, pending, totalTarget: targetCount };
}

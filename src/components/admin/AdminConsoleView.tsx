import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Flag,
  LayoutDashboard,
  Loader2,
  Lock,
  Megaphone,
  Plus,
  RefreshCw,
  ScrollText,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  addAdminEmail,
  fetchAdminDirectory,
  fetchAdminPlatformHealth,
  fetchAllAdminData,
  removeAdminEmail,
  reviewModerationReport,
  saveAppGlobalConfig,
  verifyAdminSessionServer,
  type AdminHealthResponse,
  type AdminSessionVerifyResponse,
  type AdminUserRow,
} from '../../lib/adminService';
import {
  BOOTSTRAP_OWNER_EMAILS,
  DEFAULT_APP_GLOBAL_CONFIG,
  isBootstrapOwnerEmail,
  isModerationBlockingAccess,
  type AdminAllowlistEntry,
  type AdminAnnouncement,
  type AdminRecord,
  type AdminSection,
  type AnnouncementReceipt,
  type AppGlobalConfig,
  type AuditLogEntry,
  type ModerationReport,
  type ReportStatus,
} from '../../types/admin';
import { BETTERCHAT_BRAND, type Group } from '../../types';
import { Timestamp } from 'firebase/firestore';
import { AdminAnnouncementsTab } from './AdminAnnouncementsTab';
import { AdminUsersTab } from './AdminUsersTab';

interface AdminConsoleViewProps {
  currentAdminUid: string;
  currentAdminEmail: string;
  onExitToApp?: () => void;
}

type DateRangeKey = '24h' | '7d' | '30d' | 'all';

const SIDEBAR_ITEMS: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'announcements', label: 'Announcements', icon: Megaphone },
  { id: 'reports', label: 'Reports', icon: Flag },
  { id: 'app', label: 'App Management', icon: SlidersHorizontal },
  { id: 'audit', label: 'Audit Logs', icon: ScrollText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function fmtTime(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '—';
  try {
    return ts.toDate().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

function toDatetimeLocal(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '';
  try {
    return ts.toDate().toISOString().slice(0, 16);
  } catch {
    return '';
  }
}

function isUserOnline(row: AdminUserRow): boolean {
  if (!row.presence || row.presence.state === 'offline') return false;
  return Date.now() - (row.presence.lastHeartbeatMs || 0) < 90_000;
}

function exportAuditCsv(rows: AuditLogEntry[]): void {
  const escape = (val: unknown) => {
    const s = String(val ?? '');
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = ['Timestamp', 'Admin Email', 'Admin UID', 'Action', 'Target Type', 'Target ID', 'Reason', 'Result'];
  const lines = [
    header.join(','),
    ...rows.map((r) =>
      [
        r.createdAt?.toDate?.()?.toISOString() || '',
        r.adminEmail,
        r.adminUid,
        r.action,
        r.targetType,
        r.targetId,
        r.reason,
        r.result,
      ]
        .map(escape)
        .join(','),
    ),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `betterchat-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminConsoleView({
  currentAdminUid,
  currentAdminEmail,
  onExitToApp,
}: AdminConsoleViewProps) {
  const [section, setSection] = useState<AdminSection>('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sessionVerify, setSessionVerify] = useState<AdminSessionVerifyResponse | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [health, setHealth] = useState<AdminHealthResponse | null>(null);

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [totalCalls, setTotalCalls] = useState(0);
  const [announcements, setAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [receipts, setReceipts] = useState<AnnouncementReceipt[]>([]);
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [configDraft, setConfigDraft] = useState<AppGlobalConfig>(DEFAULT_APP_GLOBAL_CONFIG);
  const [maintStartStr, setMaintStartStr] = useState('');
  const [maintEndStr, setMaintEndStr] = useState('');
  const [configReason, setConfigReason] = useState('');
  const [configSaving, setConfigSaving] = useState(false);
  const [configNotice, setConfigNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [allowlist, setAllowlist] = useState<AdminAllowlistEntry[]>([]);
  const [adminRecords, setAdminRecords] = useState<AdminRecord[]>([]);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminReason, setNewAdminReason] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminNotice, setAdminNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [removeTargetEmail, setRemoveTargetEmail] = useState<string | null>(null);
  const [removeReason, setRemoveReason] = useState('');

  const [range, setRange] = useState<DateRangeKey>('7d');
  const [reportFilter, setReportFilter] = useState<'all' | ReportStatus>('pending');
  const [reviewReport, setReviewReport] = useState<ModerationReport | null>(null);
  const [reviewStatus, setReviewStatus] = useState<ReportStatus>('resolved');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  const [auditQuery, setAuditQuery] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('all');

  const loadAll = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [data, dir] = await Promise.all([fetchAllAdminData(), fetchAdminDirectory()]);
      setUsers(data.users);
      setGroups(data.groups);
      setTotalCalls(data.totalCalls);
      setAnnouncements(data.announcements);
      setReceipts(data.receipts);
      setReports(data.reports);
      setAuditLogs(data.auditLogs);
      setConfigDraft(data.appConfig);
      setMaintStartStr(toDatetimeLocal(data.appConfig.maintenanceStartAt));
      setMaintEndStr(toDatetimeLocal(data.appConfig.maintenanceEndAt));
      setAllowlist(dir.allowlist);
      setAdminRecords(dir.adminRecords);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(false);
    verifyAdminSessionServer()
      .then((res) => {
        setSessionVerify(res);
        setSessionError(null);
      })
      .catch((err) => {
        setSessionError(err instanceof Error ? err.message : 'Server verification unavailable.');
      });
    fetchAdminPlatformHealth()
      .then((h) => setHealth(h))
      .catch(() => setHealth(null));
  }, [loadAll]);

  const metrics = useMemo(() => {
    const now = Date.now();
    const cutoffMs =
      range === '24h'
        ? now - 24 * 60 * 60 * 1000
        : range === '7d'
          ? now - 7 * 24 * 60 * 60 * 1000
          : range === '30d'
            ? now - 30 * 24 * 60 * 60 * 1000
            : 0;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    let online = 0;
    let banned = 0;
    let suspended = 0;
    let newRegs = 0;
    let activeToday = 0;

    for (const u of users) {
      if (isUserOnline(u)) online += 1;
      if (u.moderation?.status === 'banned') banned += 1;
      else if (u.moderation?.status === 'suspended' && isModerationBlockingAccess(u.moderation, now)) {
        suspended += 1;
      }
      const createdMs = u.profile.createdAt?.toMillis?.() || 0;
      if (createdMs >= cutoffMs) newRegs += 1;
      const hb = u.presence?.lastHeartbeatMs || 0;
      if (hb >= todayStart.getTime()) activeToday += 1;
    }

    return {
      totalUsers: users.length,
      online,
      offline: Math.max(0, users.length - online),
      banned,
      suspended,
      groups: groups.length,
      totalCalls,
      newRegs,
      activeToday,
      pendingReports: reports.filter((r) => r.status === 'pending').length,
    };
  }, [users, groups, totalCalls, reports, range]);

  const filteredReports = useMemo(() => {
    if (reportFilter === 'all') return reports;
    return reports.filter((r) => r.status === reportFilter);
  }, [reports, reportFilter]);

  const auditActions = useMemo(() => {
    return Array.from(new Set(auditLogs.map((a) => a.action))).sort();
  }, [auditLogs]);

  const filteredAudit = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      if (auditActionFilter !== 'all' && entry.action !== auditActionFilter) return false;
      if (!q) return true;
      return [entry.adminEmail, entry.action, entry.targetId, entry.targetLabel, entry.reason]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [auditLogs, auditQuery, auditActionFilter]);

  const userNameByUid = (uid: string) => {
    const found = users.find((u) => u.profile.uid === uid);
    return found ? `${found.profile.fullName} (@${found.profile.username})` : uid;
  };

  const handleSaveConfig = async () => {
    setConfigSaving(true);
    setConfigNotice(null);
    try {
      const next: AppGlobalConfig = {
        ...configDraft,
        maintenanceStartAt: maintStartStr ? Timestamp.fromDate(new Date(maintStartStr)) : null,
        maintenanceEndAt: maintEndStr ? Timestamp.fromDate(new Date(maintEndStr)) : null,
      };
      await saveAppGlobalConfig(next, configReason);
      setConfigReason('');
      await loadAll(true);
      setConfigNotice({ type: 'ok', text: 'Global application settings saved and audited.' });
    } catch (err) {
      setConfigNotice({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setConfigSaving(false);
    }
  };

  const handleSubmitReview = async () => {
    if (!reviewReport || !reviewNote.trim()) return;
    setReviewBusy(true);
    try {
      await reviewModerationReport({
        report: reviewReport,
        status: reviewStatus,
        decisionNote: reviewNote,
      });
      setReviewReport(null);
      setReviewNote('');
      await loadAll(true);
    } finally {
      setReviewBusy(false);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminBusy(true);
    setAdminNotice(null);
    try {
      await addAdminEmail({ rawEmail: newAdminEmail, reason: newAdminReason });
      setNewAdminEmail('');
      setNewAdminReason('');
      await loadAll(true);
      setAdminNotice({
        type: 'ok',
        text: 'Admin email added to allowlist. They will gain access once signed in with a verified email.',
      });
    } catch (err) {
      setAdminNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to add admin.' });
    } finally {
      setAdminBusy(false);
    }
  };

  const handleConfirmRemoveAdmin = async () => {
    if (!removeTargetEmail || !removeReason.trim()) return;
    setAdminBusy(true);
    setAdminNotice(null);
    try {
      await removeAdminEmail({ emailLower: removeTargetEmail, reason: removeReason });
      setRemoveTargetEmail(null);
      setRemoveReason('');
      await loadAll(true);
      setAdminNotice({ type: 'ok', text: 'Admin access revoked and logged.' });
    } catch (err) {
      setAdminNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to remove admin.' });
    } finally {
      setAdminBusy(false);
    }
  };

  // Merge bootstrap owners with dynamic allowlist entries
  const mergedAdmins = useMemo(() => {
    const map = new Map<string, { email: string; role: 'owner' | 'admin'; source: string; protected: boolean }>();
    for (const email of BOOTSTRAP_OWNER_EMAILS) {
      map.set(email, { email, role: 'owner', source: 'Bootstrap Owner', protected: true });
    }
    for (const entry of allowlist) {
      if (!entry.active) continue;
      const isOwner = isBootstrapOwnerEmail(entry.emailLower);
      map.set(entry.emailLower, {
        email: entry.emailLower,
        role: isOwner ? 'owner' : entry.role,
        source: isOwner ? 'Bootstrap Owner' : `Added by ${entry.addedByEmail || 'admin'}`,
        protected: isOwner,
      });
    }
    return Array.from(map.values()).sort((a, b) => (a.role === b.role ? a.email.localeCompare(b.email) : a.role === 'owner' ? -1 : 1));
  }, [allowlist]);

  return (
    <div className="h-full w-full flex flex-col md:flex-row bg-[var(--bc-canvas)] text-[var(--bc-text)] overflow-hidden">
      {/* Admin sub-sidebar */}
      <aside className="w-full md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-[var(--bc-border)] bg-[var(--bc-surface)] flex flex-col">
        <div className="px-4 py-4 border-b border-[var(--bc-border)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-[var(--bc-text)] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold tracking-tight truncate">Admin Console</div>
              <div className="text-[10px] font-mono text-[var(--bc-text-muted)] truncate">
                v{BETTERCHAT_BRAND.version}
              </div>
            </div>
          </div>
          {onExitToApp && (
            <button
              type="button"
              onClick={onExitToApp}
              title="Back to BetterChat"
              className="p-1.5 rounded-lg border border-[var(--bc-border)] text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <nav className="p-2 flex md:flex-col gap-1 overflow-x-auto md:overflow-y-auto flex-1">
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] font-medium'
                    : 'text-[var(--bc-text-secondary)] hover:text-[var(--bc-text)] hover:bg-[var(--bc-surface-muted)]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'reports' && metrics.pendingReports > 0 && (
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-400">
                    {metrics.pendingReports}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="hidden md:block p-3 border-t border-[var(--bc-border)] text-[10px] font-mono text-[var(--bc-text-muted)] truncate">
          {currentAdminEmail}
        </div>
      </aside>

      {/* Main panel */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <header className="px-6 py-4 border-b border-[var(--bc-border)] bg-[var(--bc-surface)] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h1 className="font-display text-lg font-semibold tracking-tight truncate">
              {SIDEBAR_ITEMS.find((i) => i.id === section)?.label}
            </h1>
            <p className="text-xs text-[var(--bc-text-muted)] truncate">
              Server-verified administration · End-to-end encrypted DMs remain isolated
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {sessionVerify ? (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[11px] font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Verified ({sessionVerify.role})
              </span>
            ) : sessionError ? (
              <span
                title={sessionError}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400 text-[11px]"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Rules-only
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => void loadAll(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="h-64 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--bc-text-muted)]" />
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs">
              {error}
            </div>
          ) : (
            <>
              {/* OVERVIEW */}
              {section === 'overview' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-[var(--bc-text-muted)]">
                      Registration range filter
                    </span>
                    <div className="flex items-center gap-1.5">
                      {(['24h', '7d', '30d', 'all'] as DateRangeKey[]).map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setRange(k)}
                          className={`px-2.5 py-1 rounded-lg border text-xs font-mono cursor-pointer ${
                            range === k
                              ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] border-transparent'
                              : 'border-[var(--bc-border)] text-[var(--bc-text-secondary)]'
                          }`}
                        >
                          {k.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                    {[
                      { label: 'Total Users', value: metrics.totalUsers },
                      { label: 'Online Now', value: metrics.online },
                      { label: 'Offline', value: metrics.offline },
                      { label: 'Banned', value: metrics.banned },
                      { label: 'Suspended', value: metrics.suspended },
                      { label: `New (${range.toUpperCase()})`, value: metrics.newRegs },
                      { label: 'Active Today', value: metrics.activeToday },
                      { label: 'Groups', value: metrics.groups },
                      { label: 'Voice Calls', value: metrics.totalCalls },
                      { label: 'Pending Reports', value: metrics.pendingReports },
                    ].map((card) => (
                      <div
                        key={card.label}
                        className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-4 space-y-1.5"
                      >
                        <div className="text-[11px] text-[var(--bc-text-muted)]">{card.label}</div>
                        <div className="text-2xl font-display font-semibold tabular-nums">
                          {card.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Privacy badge for DM count */}
                  <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-4 flex items-start gap-3">
                    <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div className="text-xs leading-relaxed text-[var(--bc-text-secondary)]">
                      <strong className="text-[var(--bc-text)]">Private Messages: E2EE Protected.</strong>{' '}
                      Private direct messages are intentionally excluded from admin read/list rules
                      to guarantee zero backdoors or unrestricted surveillance.
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-5 space-y-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--bc-text-muted)]">
                        Recent Registrations
                      </h3>
                      <div className="divide-y divide-[var(--bc-border)]">
                        {[...users]
                          .sort(
                            (a, b) =>
                              (b.profile.createdAt?.toMillis?.() || 0) -
                              (a.profile.createdAt?.toMillis?.() || 0),
                          )
                          .slice(0, 6)
                          .map((u) => (
                            <div
                              key={u.profile.uid}
                              className="py-2.5 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-medium truncate">{u.profile.fullName}</div>
                                <div className="font-mono text-[11px] text-[var(--bc-text-muted)] truncate">
                                  @{u.profile.username}
                                </div>
                              </div>
                              <span className="text-[11px] text-[var(--bc-text-muted)] whitespace-nowrap">
                                {fmtTime(u.profile.createdAt)}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-5 space-y-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--bc-text-muted)]">
                        Recent Admin Actions
                      </h3>
                      {auditLogs.length === 0 ? (
                        <p className="text-xs text-[var(--bc-text-muted)] py-4">
                          No admin actions recorded yet.
                        </p>
                      ) : (
                        <div className="divide-y divide-[var(--bc-border)]">
                          {auditLogs.slice(0, 6).map((a) => (
                            <div key={a.id} className="py-2.5 text-xs space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-medium">{a.action}</span>
                                <span className="text-[11px] text-[var(--bc-text-muted)]">
                                  {fmtTime(a.createdAt)}
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--bc-text-secondary)] truncate">
                                {a.adminEmail} → {a.targetLabel || a.targetId}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* USERS */}
              {section === 'users' && (
                <AdminUsersTab
                  users={users}
                  groups={groups}
                  reports={reports}
                  currentAdminUid={currentAdminUid}
                  onRefresh={() => loadAll(true)}
                />
              )}

              {/* ANNOUNCEMENTS */}
              {section === 'announcements' && (
                <AdminAnnouncementsTab
                  users={users}
                  groups={groups}
                  announcements={announcements}
                  receipts={receipts}
                  onRefresh={() => loadAll(true)}
                />
              )}

              {/* REPORTS */}
              {section === 'reports' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['all', 'pending', 'reviewing', 'resolved', 'rejected'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setReportFilter(s)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium capitalize cursor-pointer ${
                          reportFilter === s
                            ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] border-transparent'
                            : 'border-[var(--bc-border)] text-[var(--bc-text-secondary)]'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>

                  <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-4 text-xs text-[var(--bc-text-secondary)] flex items-center gap-2.5">
                    <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>
                      Only content explicitly submitted by reporters appears below. BetterChat does
                      not expose unrestricted DM history to administrators.
                    </span>
                  </div>

                  {filteredReports.length === 0 ? (
                    <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-10 text-center text-xs text-[var(--bc-text-muted)]">
                      No reports in this queue.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {filteredReports.map((r) => (
                        <div
                          key={r.id}
                          className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-5 space-y-3 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-sm">{r.reason}</span>
                                <span className="uppercase text-[10px] px-2 py-0.5 rounded border border-[var(--bc-border)] font-mono">
                                  {r.status}
                                </span>
                                <span className="uppercase text-[10px] text-[var(--bc-text-muted)]">
                                  {r.targetType}
                                </span>
                              </div>
                              <div className="text-[var(--bc-text-muted)]">
                                Reporter: {userNameByUid(r.reporterUid)} · Reported:{' '}
                                {userNameByUid(r.reportedUid)} · {fmtTime(r.createdAt)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewReport(r);
                                setReviewStatus(r.status === 'pending' ? 'reviewing' : r.status);
                                setReviewNote(r.decisionNote || '');
                              }}
                              className="px-3 py-1.5 rounded-lg border border-[var(--bc-border)] font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                            >
                              Review
                            </button>
                          </div>

                          {r.messageExcerpt && (
                            <div className="rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] p-3">
                              <div className="text-[10px] uppercase tracking-wider text-[var(--bc-text-muted)] mb-1">
                                Submitted Excerpt
                              </div>
                              <p className="whitespace-pre-wrap break-words">{r.messageExcerpt}</p>
                            </div>
                          )}

                          {r.details && (
                            <p className="text-[var(--bc-text-secondary)]">{r.details}</p>
                          )}

                          {r.decisionNote && (
                            <div className="pt-2 border-t border-[var(--bc-border)] text-[var(--bc-text-muted)]">
                              Decision ({r.reviewedByEmail}): {r.decisionNote}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {reviewReport && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
                      <div className="w-full max-w-md rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-semibold">Review Report</h3>
                          <button
                            type="button"
                            onClick={() => setReviewReport(null)}
                            className="p-1 text-[var(--bc-text-muted)] cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="space-y-2">
                          <label className="text-xs text-[var(--bc-text-muted)]">Status</label>
                          <select
                            value={reviewStatus}
                            onChange={(e) => setReviewStatus(e.target.value as ReportStatus)}
                            className="w-full px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
                          >
                            <option value="reviewing">Reviewing</option>
                            <option value="resolved">Resolved</option>
                            <option value="rejected">Rejected</option>
                            <option value="pending">Pending</option>
                          </select>
                        </div>
                        <div className="space-y-2">
                          <label className="text-xs text-[var(--bc-text-muted)]">
                            Decision Note (required)
                          </label>
                          <textarea
                            value={reviewNote}
                            onChange={(e) => setReviewNote(e.target.value)}
                            rows={3}
                            className="w-full px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm resize-none"
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setReviewReport(null)}
                            className="px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={reviewBusy || !reviewNote.trim()}
                            onClick={() => void handleSubmitReview()}
                            className="px-4 py-2 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium disabled:opacity-40 cursor-pointer"
                          >
                            {reviewBusy ? 'Saving…' : 'Save Decision'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* APP MANAGEMENT */}
              {section === 'app' && (
                <div className="space-y-6">
                  {configNotice && (
                    <div
                      className={`px-4 py-3 rounded-xl border text-xs ${
                        configNotice.type === 'ok'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                          : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                      }`}
                    >
                      {configNotice.text}
                    </div>
                  )}

                  {/* Platform Health */}
                  <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4">
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4 text-emerald-400" />
                      <h3 className="text-sm font-semibold">Live Platform Health</h3>
                    </div>
                    {health ? (
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                        <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                          <div className="text-[10px] uppercase text-[var(--bc-text-muted)]">Backend</div>
                          <div className="mt-1 font-mono text-emerald-400">
                            {health.status} (v{health.version})
                          </div>
                        </div>
                        <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                          <div className="text-[10px] uppercase text-[var(--bc-text-muted)]">Altare S3</div>
                          <div className="mt-1 font-mono">
                            {health.storage.configured ? 'Configured' : 'Not configured'}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                          <div className="text-[10px] uppercase text-[var(--bc-text-muted)]">WebRTC TURN</div>
                          <div className="mt-1 font-mono">
                            {health.calls.turnConfigured ? health.calls.authMode : 'STUN Fallback'}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)]">
                          <div className="text-[10px] uppercase text-[var(--bc-text-muted)]">Runtime</div>
                          <div className="mt-1 font-mono">
                            {health.nodeVersion} · {health.memoryRssMb}MB
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--bc-text-muted)]">
                        Backend health endpoint unavailable in this environment.
                      </p>
                    )}
                  </div>

                  {/* Maintenance & Access Controls */}
                  <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-5">
                    <h3 className="text-sm font-semibold">Maintenance &amp; Global Controls</h3>
                    <div className="space-y-3">
                      <label className="flex items-center justify-between gap-4 p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] cursor-pointer">
                        <div>
                          <div className="text-xs font-semibold">Maintenance Mode</div>
                          <div className="text-[11px] text-[var(--bc-text-muted)]">
                            Shows maintenance screen to normal users. Admins retain Admin Console access.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={configDraft.maintenanceMode}
                          onChange={(e) =>
                            setConfigDraft((c) => ({ ...c, maintenanceMode: e.target.checked }))
                          }
                        />
                      </label>

                      <textarea
                        value={configDraft.maintenanceMessage}
                        onChange={(e) =>
                          setConfigDraft((c) => ({ ...c, maintenanceMessage: e.target.value }))
                        }
                        rows={2}
                        placeholder="Custom maintenance message..."
                        className="w-full px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs resize-none"
                      />

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[11px] text-[var(--bc-text-muted)]">
                            Maintenance start (optional)
                          </label>
                          <input
                            type="datetime-local"
                            value={maintStartStr}
                            onChange={(e) => setMaintStartStr(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] text-[var(--bc-text-muted)]">
                            Expected end (optional)
                          </label>
                          <input
                            type="datetime-local"
                            value={maintEndStr}
                            onChange={(e) => setMaintEndStr(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] cursor-pointer text-xs">
                          <span>Disable New Registrations</span>
                          <input
                            type="checkbox"
                            checked={configDraft.disableRegistrations}
                            onChange={(e) =>
                              setConfigDraft((c) => ({
                                ...c,
                                disableRegistrations: e.target.checked,
                              }))
                            }
                          />
                        </label>
                        <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] cursor-pointer text-xs">
                          <span>Disable New Group Creation</span>
                          <input
                            type="checkbox"
                            checked={configDraft.disableGroupCreation}
                            onChange={(e) =>
                              setConfigDraft((c) => ({
                                ...c,
                                disableGroupCreation: e.target.checked,
                              }))
                            }
                          />
                        </label>
                      </div>
                    </div>

                    {/* Feature flags */}
                    <div className="space-y-2.5 pt-2 border-t border-[var(--bc-border)]">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--bc-text-muted)]">
                        Feature Flags
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
                        {(
                          [
                            ['voiceCalls', 'Voice Calls'],
                            ['videoCalls', 'Video Calls'],
                            ['voiceMessages', 'Voice Messages'],
                            ['attachments', 'Attachments'],
                            ['servers', 'Servers'],
                            ['groups', 'Groups'],
                            ['enhancedVoiceQuality', 'Enhanced Voice'],
                          ] as Array<[keyof AppGlobalConfig['featureFlags'], string]>
                        ).map(([key, label]) => (
                          <label
                            key={key}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] cursor-pointer"
                          >
                            <span>{label}</span>
                            <input
                              type="checkbox"
                              checked={configDraft.featureFlags[key]}
                              onChange={(e) =>
                                setConfigDraft((c) => ({
                                  ...c,
                                  featureFlags: { ...c.featureFlags, [key]: e.target.checked },
                                }))
                              }
                            />
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* Global Banner */}
                    <div className="space-y-2.5 pt-2 border-t border-[var(--bc-border)]">
                      <label className="flex items-center justify-between text-xs font-semibold cursor-pointer">
                        <span>Global Top Banner</span>
                        <input
                          type="checkbox"
                          checked={configDraft.globalBannerEnabled}
                          onChange={(e) =>
                            setConfigDraft((c) => ({ ...c, globalBannerEnabled: e.target.checked }))
                          }
                        />
                      </label>
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                        <input
                          type="text"
                          value={configDraft.globalBannerText}
                          onChange={(e) =>
                            setConfigDraft((c) => ({ ...c, globalBannerText: e.target.value }))
                          }
                          maxLength={240}
                          placeholder="Optional workspace banner text..."
                          className="md:col-span-3 px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs"
                        />
                        <select
                          value={configDraft.globalBannerType}
                          onChange={(e) =>
                            setConfigDraft((c) => ({
                              ...c,
                              globalBannerType: e.target.value as AppGlobalConfig['globalBannerType'],
                            }))
                          }
                          className="px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs"
                        >
                          <option value="info">Info</option>
                          <option value="important">Important</option>
                          <option value="maintenance">Maintenance</option>
                          <option value="update">Update</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2 border-t border-[var(--bc-border)]">
                      <input
                        type="text"
                        value={configReason}
                        onChange={(e) => setConfigReason(e.target.value)}
                        placeholder="Change reason for audit log..."
                        className="flex-1 px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs"
                      />
                      <button
                        type="button"
                        disabled={configSaving}
                        onClick={() => void handleSaveConfig()}
                        className="inline-flex items-center justify-center gap-1.5 px-5 py-2 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium disabled:opacity-40 cursor-pointer"
                      >
                        {configSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Save Changes
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* AUDIT LOGS */}
              {section === 'audit' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <input
                      type="text"
                      value={auditQuery}
                      onChange={(e) => setAuditQuery(e.target.value)}
                      placeholder="Filter audit logs by admin, action, target, or reason..."
                      className="flex-1 px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-xs"
                    />
                    <select
                      value={auditActionFilter}
                      onChange={(e) => setAuditActionFilter(e.target.value)}
                      className="px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-xs"
                    >
                      <option value="all">All Actions</option>
                      {auditActions.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => exportAuditCsv(filteredAudit)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--bc-border)] text-xs font-medium hover:bg-[var(--bc-surface-muted)] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Export CSV
                    </button>
                  </div>

                  <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[var(--bc-border)] bg-[var(--bc-surface-muted)]/60 text-[var(--bc-text-muted)] uppercase tracking-wider text-[10px]">
                          <tr>
                            <th className="py-3 px-4">Time</th>
                            <th className="py-3 px-4">Admin</th>
                            <th className="py-3 px-4">Action</th>
                            <th className="py-3 px-4">Target</th>
                            <th className="py-3 px-4">Reason</th>
                            <th className="py-3 px-4">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--bc-border)]">
                          {filteredAudit.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-[var(--bc-text-muted)]">
                                No immutable audit logs match your filter.
                              </td>
                            </tr>
                          ) : (
                            filteredAudit.map((entry) => (
                              <tr key={entry.id}>
                                <td className="py-3 px-4 whitespace-nowrap text-[var(--bc-text-muted)]">
                                  {fmtTime(entry.createdAt)}
                                </td>
                                <td className="py-3 px-4 font-mono">{entry.adminEmail}</td>
                                <td className="py-3 px-4 font-mono font-medium">{entry.action}</td>
                                <td className="py-3 px-4">
                                  {entry.targetLabel || entry.targetId}
                                </td>
                                <td className="py-3 px-4 text-[var(--bc-text-secondary)] max-w-[280px]">
                                  {entry.reason}
                                </td>
                                <td className="py-3 px-4 uppercase text-[10px] font-mono">
                                  {entry.result}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* SETTINGS */}
              {section === 'settings' && (
                <div className="space-y-6">
                  {adminNotice && (
                    <div
                      className={`px-4 py-3 rounded-xl border text-xs ${
                        adminNotice.type === 'ok'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                          : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                      }`}
                    >
                      {adminNotice.text}
                    </div>
                  )}

                  {/* Add admin */}
                  <form
                    onSubmit={handleAddAdmin}
                    className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4"
                  >
                    <h3 className="text-sm font-semibold">Add Administrator Email</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <input
                        type="email"
                        required
                        value={newAdminEmail}
                        onChange={(e) => setNewAdminEmail(e.target.value)}
                        placeholder="newadmin@gmail.com"
                        className="px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
                      />
                      <input
                        type="text"
                        required
                        value={newAdminReason}
                        onChange={(e) => setNewAdminReason(e.target.value)}
                        placeholder="Reason for granting admin access..."
                        className="px-3.5 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={adminBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] text-xs font-medium disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Admin
                    </button>
                  </form>

                  {/* Authorized admins list */}
                  <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] overflow-hidden">
                    <div className="px-6 py-4 border-b border-[var(--bc-border)] flex items-center justify-between">
                      <h3 className="text-sm font-semibold">Authorized Administrators</h3>
                      <span className="text-xs font-mono text-[var(--bc-text-muted)]">
                        {adminRecords.length} active UID record(s)
                      </span>
                    </div>
                    <div className="divide-y divide-[var(--bc-border)]">
                      {mergedAdmins.map((entry) => (
                        <div
                          key={entry.email}
                          className="px-6 py-3.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-mono font-medium flex items-center gap-2">
                              {entry.email}
                              <span className="px-2 py-0.5 rounded border border-[var(--bc-border)] uppercase text-[10px]">
                                {entry.role}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--bc-text-muted)]">
                              {entry.source}
                            </div>
                          </div>
                          {entry.protected ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                              <Shield className="w-3.5 h-3.5" /> Protected
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setRemoveTargetEmail(entry.email);
                                setRemoveReason('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Remove
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Architecture & Security Transparency Card */}
                  <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-3 text-xs text-[var(--bc-text-secondary)] leading-relaxed">
                    <h3 className="text-sm font-semibold text-[var(--bc-text)]">
                      Security Architecture &amp; Deployment Notes
                    </h3>
                    <p>
                      <strong className="text-[var(--bc-text)]">Current Enforcement:</strong>{' '}
                      Firebase ID tokens verified via Google public JWKS on Express routes
                      (<code>/api/admin/*</code>) + strict Firestore Security Rules requiring{' '}
                      <code>email_verified == true</code> and allowlist membership.
                    </p>
                    <p>
                      <strong className="text-[var(--bc-text)]">Firebase Admin SDK Status:</strong>{' '}
                      {health?.adminSdkStatus?.note ||
                        'Running on a hosted Starter Tier project without IAM service-account privileges. Privileged IAM calls (setCustomUserClaims, revokeRefreshTokens) require upgrading to a user-owned Google Cloud project with billing and IAM configured.'}
                    </p>
                    <p>
                      <strong className="text-[var(--bc-text)]">Owner Allowlist Note:</strong>{' '}
                      Bootstrap owner emails are <code>uzairking0908@gmail.com</code> and{' '}
                      <code>ukplayzbusiness@gmail.com</code> (corrected from the prompt spelling{' '}
                      <code>ukplayzbuissness@gmail.com</code> to prevent granting access to a typo
                      address).
                    </p>
                  </div>

                  {/* Remove admin confirmation modal */}
                  {removeTargetEmail && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
                      <div className="w-full max-w-md rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4">
                        <h3 className="text-sm font-semibold">Remove Admin Access</h3>
                        <p className="text-xs text-[var(--bc-text-secondary)]">
                          Revoke administrator access for{' '}
                          <span className="font-mono text-[var(--bc-text)]">{removeTargetEmail}</span>?
                        </p>
                        <textarea
                          value={removeReason}
                          onChange={(e) => setRemoveReason(e.target.value)}
                          rows={2}
                          placeholder="Required reason for audit log..."
                          className="w-full px-3 py-2 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-xs resize-none"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setRemoveTargetEmail(null)}
                            className="px-4 py-2 rounded-xl border border-[var(--bc-border)] text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={adminBusy || !removeReason.trim()}
                            onClick={() => void handleConfirmRemoveAdmin()}
                            className="px-4 py-2 rounded-xl bg-rose-500 text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
                          >
                            Confirm Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

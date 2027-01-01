import { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { useAuth } from '../../context/AuthContext';
import { playNotificationTone } from '../../lib/audio';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { createNotification, fetchMultipleProfiles } from '../../lib/firestoreService';
import type {
  AppNotification,
  CallSession,
  Conversation,
  FriendRequest,
  Friendship,
  Group,
  NavSection,
  Server,
  UserProfile,
} from '../../types';
import { ActiveCallOverlay } from '../calls/ActiveCallOverlay';
import { Sidebar } from '../layout/Sidebar';
import { TitleBar } from '../layout/TitleBar';
import { GlobalSearchModal } from '../modals/GlobalSearchModal';
import { CallsView } from '../views/CallsView';
import { FriendsView } from '../views/FriendsView';
import { GroupsView } from '../views/GroupsView';
import { HomeView } from '../views/HomeView';
import { MessagesView } from '../views/MessagesView';
import { NotificationsView } from '../views/NotificationsView';
import { ProfileView } from '../views/ProfileView';
import { ServersView } from '../views/ServersView';
import { SettingsView } from '../views/SettingsView';

export function MainWorkspace() {
  const { user, profile, privateAccount, settings, deviceKeys, updateBlockedUsers } = useAuth();

  const [section, setSection] = useState<NavSection>('home');
  const [searchOpen, setSearchOpen] = useState(false);

  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FriendRequest[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequest[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [servers, setServers] = useState<Server[]>([]);
  const [calls, setCalls] = useState<CallSession[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [profilesMap, setProfilesMap] = useState<Record<string, UserProfile>>({});

  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [activeCallId, setActiveCallId] = useState<string | null>(null);

  const [friendsError, setFriendsError] = useState<string | null>(null);
  const [membershipVersion, setMembershipVersion] = useState(0);
  const uid = user?.uid || '';

  // Keyboard shortcuts (Ctrl+K / Cmd+K search, Alt+1..5 quick nav)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Load user's groups and servers via scoped collectionGroup('members') query
  const refreshMemberships = useCallback(() => {
    setMembershipVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (!uid) return;
    const loadMemberships = async () => {
      try {
        const snap = await getDocs(
          query(collectionGroup(db, 'members'), where('uid', '==', uid), limit(100)),
        );
        const groupIds: string[] = [];
        const serverIds: string[] = [];
        snap.docs.forEach((d) => {
          const parentDoc = d.ref.parent.parent;
          const parentCol = parentDoc?.parent.id;
          if (parentCol === 'groups' && parentDoc?.id) groupIds.push(parentDoc.id);
          if (parentCol === 'servers' && parentDoc?.id) serverIds.push(parentDoc.id);
        });

        const [loadedGroups, loadedServers] = await Promise.all([
          Promise.all(
            Array.from(new Set(groupIds)).map(async (id) => {
              try {
                const s = await getDoc(doc(db, 'groups', id));
                return s.exists() ? ({ id: s.id, ...(s.data() as Omit<Group, 'id'>) } as Group) : null;
              } catch {
                return null;
              }
            }),
          ),
          Promise.all(
            Array.from(new Set(serverIds)).map(async (id) => {
              try {
                const s = await getDoc(doc(db, 'servers', id));
                return s.exists() ? ({ id: s.id, ...(s.data() as Omit<Server, 'id'>) } as Server) : null;
              } catch {
                return null;
              }
            }),
          ),
        ]);

        setGroups(loadedGroups.filter(Boolean) as Group[]);
        setServers(loadedServers.filter(Boolean) as Server[]);
      } catch (err) {
        console.error('Membership sync error:', err);
      }
    };
    void loadMemberships();
  }, [uid, membershipVersion]);

  // Real-time listeners for friendships, requests, conversations, calls, notifications
  useEffect(() => {
    if (!uid) return;

    const onFriendSyncError = (error: unknown, path: string) => {
      console.error(`Firestore Error on ${path}:`, error);
      const msg = error instanceof Error ? error.message : String(error);
      setFriendsError(`Unable to load ${path}: ${msg}`);
    };

    const unsubFriends = onSnapshot(
      query(collection(db, 'friendships'), where('participants', 'array-contains', uid), limit(200)),
      (snap) => {
        setFriendsError(null);
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Friendship, 'id'>) }));
        setFriendships(list);
        const uids = list.flatMap((f) => f.participants).filter((id) => id !== uid);
        void fetchMultipleProfiles(uids).then((map) => setProfilesMap((prev) => ({ ...prev, ...map })));
      },
      (error) => onFriendSyncError(error, 'friendships'),
    );

    const unsubIncoming = onSnapshot(
      query(
        collection(db, 'friendRequests'),
        where('toUid', '==', uid),
        where('status', '==', 'pending'),
        limit(50),
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }));
        setIncomingRequests(list);
        void fetchMultipleProfiles(list.map((r) => r.fromUid)).then((map) =>
          setProfilesMap((prev) => ({ ...prev, ...map })),
        );
      },
      (error) => onFriendSyncError(error, 'friendRequests'),
    );

    const unsubOutgoing = onSnapshot(
      query(
        collection(db, 'friendRequests'),
        where('fromUid', '==', uid),
        where('status', '==', 'pending'),
        limit(50),
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FriendRequest, 'id'>) }));
        setOutgoingRequests(list);
        void fetchMultipleProfiles(list.map((r) => r.toUid)).then((map) =>
          setProfilesMap((prev) => ({ ...prev, ...map })),
        );
      },
      (error) => onFriendSyncError(error, 'friendRequests'),
    );

    const unsubConvs = onSnapshot(
      query(collection(db, 'conversations'), where('participants', 'array-contains', uid), limit(80)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Conversation, 'id'>) }))
          .sort((a, b) => (b.lastMessageAt?.toMillis() || 0) - (a.lastMessageAt?.toMillis() || 0));
        setConversations(list);
        const uids = list.flatMap((c) => c.participants).filter((id) => id !== uid);
        void fetchMultipleProfiles(uids).then((map) => setProfilesMap((prev) => ({ ...prev, ...map })));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'conversations'),
    );

    const unsubCalls = onSnapshot(
      query(collection(db, 'calls'), where('participants', 'array-contains', uid), limit(40)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CallSession, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setCalls(list);
        const uids = list.flatMap((c) => c.participants).filter((id) => id !== uid);
        void fetchMultipleProfiles(uids).then((map) => setProfilesMap((prev) => ({ ...prev, ...map })));

        // Auto-surface incoming ringing call
        const ringing = list.find((c) => c.calleeId === uid && c.status === 'ringing');
        if (ringing) {
          setActiveCallId(ringing.id);
        }
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'calls'),
    );

    let initialNotifsLoaded = false;
    const unsubNotifs = onSnapshot(
      query(
        collection(db, 'notifications'),
        where('recipientUid', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(50),
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }));
        if (initialNotifsLoaded) {
          const addedUnread = snap.docChanges().some((c) => c.type === 'added' && !c.doc.data().read);
          if (addedUnread && settings.notificationSounds) {
            playNotificationTone(true);
          }
        }
        initialNotifsLoaded = true;
        setNotifications(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'notifications'),
    );

    return () => {
      unsubFriends();
      unsubIncoming();
      unsubOutgoing();
      unsubConvs();
      unsubCalls();
      unsubNotifs();
    };
  }, [uid, settings.notificationSounds]);

  // Fetch public profiles for blocked users so Blocked tab displays real names/usernames
  const blockedIdsKey = (privateAccount?.blockedUserIds || []).join(',');
  useEffect(() => {
    const blocked = privateAccount?.blockedUserIds || [];
    if (!uid || blocked.length === 0) return;
    void fetchMultipleProfiles(blocked).then((map) =>
      setProfilesMap((prev) => ({ ...prev, ...map })),
    );
  }, [uid, blockedIdsKey, privateAccount?.blockedUserIds]);

  const handleStartCall = async (peerUid: string, mode: 'audio' | 'video') => {
    if (!profile || !peerUid) return;
    const refDoc = await addDoc(collection(db, 'calls'), {
      callerId: profile.uid,
      calleeId: peerUid,
      participants: [profile.uid, peerUid].sort(),
      mode,
      status: 'ringing',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setActiveCallId(refDoc.id);
    await createNotification({
      recipientUid: peerUid,
      actorUid: profile.uid,
      type: 'call_incoming',
      title: `Incoming ${mode} call from ${profile.fullName}`,
      body: `@${profile.username}`,
      targetId: refDoc.id,
    });
  };

  const handleNavigate = (
    next: NavSection,
    payload?: { conversationId?: string; groupId?: string; serverId?: string; userId?: string },
  ) => {
    setSection(next);
    if (payload?.conversationId) setSelectedConversationId(payload.conversationId);
    if (payload?.groupId) setSelectedGroupId(payload.groupId);
    if (payload?.serverId) setSelectedServerId(payload.serverId);
  };

  if (!profile) return null;

  const unreadNotifications = notifications.filter((n) => !n.read).length;
  const activeCall = activeCallId ? calls.find((c) => c.id === activeCallId) || null : null;
  const activeCallPeerUid = activeCall
    ? activeCall.callerId === profile.uid
      ? activeCall.calleeId
      : activeCall.callerId
    : '';

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--bc-canvas)] text-[var(--bc-text)]">
      <TitleBar onOpenSearch={() => setSearchOpen(true)} />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          active={section}
          onSelect={setSection}
          profile={profile}
          unreadNotifications={unreadNotifications}
          pendingRequests={incomingRequests.length}
          activeCallCount={activeCall ? 1 : 0}
        />

        <main className="flex-1 min-w-0 min-h-0 overflow-hidden">
          {section === 'home' && (
            <HomeView
              profile={profile}
              friendsCount={friendships.length}
              pendingRequestsCount={incomingRequests.length}
              unreadNotificationsCount={unreadNotifications}
              conversations={conversations}
              groups={groups}
              servers={servers}
              profilesMap={profilesMap}
              keyFingerprint={deviceKeys?.fingerprint}
              onNavigate={handleNavigate}
            />
          )}

          {section === 'messages' && (
            <MessagesView
              currentProfile={profile}
              deviceKeys={deviceKeys}
              conversations={conversations}
              selectedConversationId={selectedConversationId}
              profilesMap={profilesMap}
              readReceiptsEnabled={settings.readReceipts}
              onSelectConversation={setSelectedConversationId}
              onStartCall={(peerUid, mode) => void handleStartCall(peerUid, mode)}
              onGoToFriends={() => setSection('friends')}
            />
          )}

          {section === 'friends' && (
            <FriendsView
              currentProfile={profile}
              friendships={friendships}
              incomingRequests={incomingRequests}
              outgoingRequests={outgoingRequests}
              blockedUserIds={privateAccount?.blockedUserIds || []}
              profilesMap={profilesMap}
              onOpenConversation={(convId) => {
                setSelectedConversationId(convId);
                setSection('messages');
              }}
              onStartCall={(peerUid, mode) => void handleStartCall(peerUid, mode)}
              onUpdateBlocked={updateBlockedUsers}
              friendsError={friendsError}
            />
          )}

          {section === 'groups' && (
            <GroupsView
              currentProfile={profile}
              groups={groups}
              selectedGroupId={selectedGroupId}
              friendships={friendships}
              profilesMap={profilesMap}
              onSelectGroup={setSelectedGroupId}
              onRefreshGroups={refreshMemberships}
            />
          )}

          {section === 'servers' && (
            <ServersView
              currentProfile={profile}
              servers={servers}
              selectedServerId={selectedServerId}
              profilesMap={profilesMap}
              onSelectServer={setSelectedServerId}
              onRefreshServers={refreshMemberships}
            />
          )}

          {section === 'calls' && (
            <CallsView
              currentUid={profile.uid}
              friendships={friendships}
              calls={calls}
              profilesMap={profilesMap}
              onStartCall={(peerUid, mode) => void handleStartCall(peerUid, mode)}
            />
          )}

          {section === 'notifications' && (
            <NotificationsView notifications={notifications} onNavigate={handleNavigate} />
          )}

          {section === 'profile' && <ProfileView />}
          {section === 'settings' && <SettingsView />}
        </main>
      </div>

      <GlobalSearchModal
        open={searchOpen}
        currentUid={profile.uid}
        groups={groups}
        servers={servers}
        onClose={() => setSearchOpen(false)}
        onNavigate={handleNavigate}
      />

      {activeCall && (
        <ActiveCallOverlay
          call={activeCall}
          currentUid={profile.uid}
          peerProfile={profilesMap[activeCallPeerUid]}
          soundEnabled={settings.callNotifications && settings.notificationSounds}
          onClose={() => setActiveCallId(null)}
        />
      )}
    </div>
  );
}

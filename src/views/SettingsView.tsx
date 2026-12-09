/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Settings, Organization Management, Staff RBAC, Approvals & Export Screen
 * Enforces Role-Based Access Control:
 * - Sales Rep: Language, Self-service Secret PIN change, Sync status, My Daily Report export, Switch User
 * - Supervisor: Above + Edit Request status tracker, Compile All Staff Daily Reports (combined & per-staff)
 * - Admin: Full Organization Management, Staff Account Provisioning/Promote/Demote/PIN Reset,
 *          Approve/Reject Supervisor Edit Requests, Audit Log, Full Backup, Danger Zone
 */

import React, { useState, useEffect } from 'react';
import {
  Store,
  Lock,
  Globe,
  Download,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Share,
  WifiOff,
  Sparkles,
  MapPin,
  Phone,
  Building2,
  Users,
  UserPlus,
  Copy,
  Check,
  KeyRound,
  LogOut,
  RefreshCw,
  ClipboardCheck,
  XCircle,
  History,
  Mail,
  Image as ImageIcon,
  Upload,
} from 'lucide-react';
import type { SupportedLanguage, UserRole } from '../types';
import {
  getAppSettings,
  updateAppSettings,
  updateVendor,
  clearEntireDatabase,
  wipeTenantLocalData,
  getAllTransactions,
  getActiveUser,
  getActiveTenant,
  setActiveSession,
  updateActiveTenantLocal,
  clearActiveSession,
  getStaffUsers,
  setStaffUsersLocal,
  getAllEditRequests,
  getAuditLogsLocal,
  setAuditLogsLocal,
  cacheLogoDataUrlLocally,
  clearCachedLogo,
} from '../db/storage';
import {
  apiUpdateTenant,
  apiDeleteTenant,
  apiListUsers,
  apiCreateUser,
  apiUpdateUser,
  apiChangePin,
  apiApproveEditRequest,
  apiRejectEditRequest,
  apiGetAuditLogs,
  apiRunRetentionMaintenance,
  apiLogin,
  apiLogout,
  tryRestoreSession,
  isNetworkOrGatewayError,
  getAuthToken,
  clearAuthToken,
} from '../db/api';
import { syncWithServer, subscribeToSyncState, type SyncState } from '../db/sync';
import { formatUsd, formatDate, hashPin } from '../utils/formatters';
import {
  getBrandLogoDisplaySrc,
  processLogoFileToPngDataUrl,
  resolveCompanyBrand,
} from '../utils/pdfLetterhead';
import type { Translations } from '../i18n/translations';
import { usePwaInstall } from '../hooks/usePwaInstall';

interface SettingsViewProps {
  t: Translations;
  currentLanguage: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  targetSection?: string | null;
  onToast?: (msg: string) => void;
  onLogout?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  t,
  currentLanguage,
  onLanguageChange,
  targetSection,
  onToast,
  onLogout,
}) => {
  const settings = getAppSettings();
  const activeUser = getActiveUser();
  const activeTenant = getActiveTenant();
  const staffUsers = getStaffUsers();
  const editRequests = getAllEditRequests();
  const auditLogs = getAuditLogsLocal();
  const userRole: UserRole = activeUser?.role || 'sales_rep';
  const isAdmin = userRole === 'admin';
  const isSupervisorOrAdmin = userRole === 'admin' || userRole === 'supervisor';

  const { isInstallable, isInstalled, isIOS, isDesktop, promptInstall } = usePwaInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);

  // Sync status & reactive auth state
  const [hasCloudToken, setHasCloudToken] = useState<boolean>(() => Boolean(getAuthToken()));
  const [syncState, setSyncState] = useState<SyncState>({
    status: navigator.onLine ? 'idle' : 'offline',
    isOnline: navigator.onLine,
    lastSyncedAt: null,
    pendingCount: 0,
    lastError: null,
  });

  useEffect(() => {
    const unsubSync = subscribeToSyncState(setSyncState);
    const onAuthChanged = () => setHasCloudToken(Boolean(getAuthToken()));
    window.addEventListener('pocket-ledger:auth-changed', onAuthChanged);
    return () => {
      unsubSync();
      window.removeEventListener('pocket-ledger:auth-changed', onAuthChanged);
    };
  }, []);

  // Reconnect cloud sync (after page reload when in-memory token & cookie are missing)
  const [reconnectPin, setReconnectPin] = useState('');
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectErr, setReconnectErr] = useState('');

  // Business Profile (Admin)
  const [businessName, setBusinessName] = useState(activeTenant?.businessName || settings.businessName || '');
  const [phoneWhatsapp, setPhoneWhatsapp] = useState(activeTenant?.phoneWhatsapp || settings.phoneNumber || '');
  const [email, setEmail] = useState(activeTenant?.email || settings.email || '');
  const [address, setAddress] = useState(activeTenant?.address || settings.address || '');
  const [city, setCity] = useState(activeTenant?.city || settings.city || '');
  const [logoAction, setLogoAction] = useState<'unchanged' | 'replace' | 'remove'>('unchanged');
  const [pendingLogoDataUrl, setPendingLogoDataUrl] = useState<string | null>(null);
  const [logoUploadError, setLogoUploadError] = useState('');
  const [isSavingOrg, setIsSavingOrg] = useState(false);
  const [isSavedProfile, setIsSavedProfile] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const savedLogoSrc = getBrandLogoDisplaySrc(activeTenant, settings);
  const logoPreviewSrc =
    logoAction === 'remove'
      ? null
      : logoAction === 'replace'
      ? pendingLogoDataUrl
      : savedLogoSrc;

  // Staff provisioning (Admin)
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newStaffDisplayName, setNewStaffDisplayName] = useState('');
  const [newStaffUsername, setNewStaffUsername] = useState('');
  const [newStaffRole, setNewStaffRole] = useState<UserRole>('sales_rep');
  const [newStaffPin, setNewStaffPin] = useState('');
  const [adminConfirmPin, setAdminConfirmPin] = useState('');
  const [showAdminPinForCreate, setShowAdminPinForCreate] = useState(false);
  const [staffError, setStaffError] = useState('');
  const [isCreatingStaff, setIsCreatingStaff] = useState(false);
  const [createdStaffCreds, setCreatedStaffCreds] = useState<{
    displayName: string;
    username: string;
    pin: string;
    role: UserRole;
  } | null>(null);

  // Staff Reset PIN inline state
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPinValue, setResetPinValue] = useState('');

  // Approvals review note
  const [reviewNotesMap, setReviewNotesMap] = useState<Record<string, string>>({});
  const [processingReqId, setProcessingReqId] = useState<string | null>(null);

  // Audit log drawer & retention maintenance
  const [showAuditLogs, setShowAuditLogs] = useState(false);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [runningRetention, setRunningRetention] = useState(false);

  // Self-service Secret PIN change
  const [currentSecretPin, setCurrentSecretPin] = useState('');
  const [newSecretPin, setNewSecretPin] = useState('');
  const [confirmSecretPin, setConfirmSecretPin] = useState('');
  const [secretPinErr, setSecretPinErr] = useState('');
  const [isChangingSecretPin, setIsChangingSecretPin] = useState(false);

  // Optional Device Lock Screen modal
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [newDevicePin, setNewDevicePin] = useState('');
  const [confirmDevicePin, setConfirmDevicePin] = useState('');
  const [devicePinError, setDevicePinError] = useState('');

  const [backupToast, setBackupToast] = useState<string | null>(null);

  // Inline danger zone confirmation (device cache reset + full workspace deletion)
  const [confirmClearStep, setConfirmClearStep] = useState(false);
  const [confirmDeleteWorkspaceStep, setConfirmDeleteWorkspaceStep] = useState(false);
  const [isDeletingWorkspace, setIsDeletingWorkspace] = useState(false);
  const [deleteWorkspaceError, setDeleteWorkspaceError] = useState('');

  const allTransactionsList = getAllTransactions();
  const txMap = new Map(allTransactionsList.map((tx) => [tx.id, tx]));

  useEffect(() => {
    if (activeTenant) {
      setBusinessName(activeTenant.businessName || '');
      setPhoneWhatsapp(activeTenant.phoneWhatsapp || '');
      setEmail(activeTenant.email || '');
      setAddress(activeTenant.address || '');
      setCity(activeTenant.city || '');
      setLogoAction('unchanged');
      setPendingLogoDataUrl(null);
    }
  }, [
    activeTenant?.id,
    activeTenant?.businessName,
    activeTenant?.phoneWhatsapp,
    activeTenant?.email,
    activeTenant?.address,
    activeTenant?.city,
    activeTenant?.logoKey,
    activeTenant?.logoUrl,
    activeTenant?.logoDataUrl,
  ]);

  useEffect(() => {
    if (!isSupervisorOrAdmin) return;
    let cancelled = false;
    (async () => {
      if (!getAuthToken()) {
        await tryRestoreSession();
      }
      if (cancelled || !getAuthToken()) return;
      apiListUsers()
        .then((res) => {
          if (!cancelled && res.users && res.users.length > 0) {
            setStaffUsersLocal(res.users);
          }
        })
        .catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
  }, [isSupervisorOrAdmin, hasCloudToken, syncState.isOnline]);

  useEffect(() => {
    if (targetSection === 'approvals') {
      const el = document.getElementById('approvals-section');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (targetSection === 'staff') {
      const el = document.getElementById('staff-management-card');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [targetSection]);

  const notify = (msg: string) => {
    setBackupToast(msg);
    onToast?.(msg);
    setTimeout(() => setBackupToast(null), 3800);
  };

  const handleCopyWorkspaceCode = async () => {
    if (!activeTenant?.workspaceCode) return;
    try {
      await navigator.clipboard.writeText(activeTenant.workspaceCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      notify(`Workspace Code: ${activeTenant.workspaceCode}`);
    }
  };

  const handleReconnectCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !activeUser) return;
    setReconnectErr('');
    if (!/^\d{4}$/.test(reconnectPin)) {
      setReconnectErr('Enter your 4-digit PIN.');
      return;
    }
    setIsReconnecting(true);
    try {
      const res = await apiLogin({
        workspaceIdentifier: activeTenant.workspaceCode,
        username: activeUser.username,
        pin: reconnectPin,
      });
      await setActiveSession(res.tenant, res.user, reconnectPin);
      setReconnectPin('');
      await syncWithServer();
      notify('Cloud sync reconnected and updated!');
    } catch (err) {
      setReconnectErr(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setIsReconnecting(false);
    }
  };

  const handleManualSync = async () => {
    const ok = await syncWithServer();
    if (ok) {
      notify('Workspace synced with D1 cloud server!');
    } else {
      notify(navigator.onLine ? 'Sign in with PIN above to sync with cloud.' : 'Offline — saved locally, will sync when online.');
    }
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoUploadError('');
    try {
      const processed = await processLogoFileToPngDataUrl(file);
      setPendingLogoDataUrl(processed);
      setLogoAction('replace');
    } catch (err) {
      setLogoUploadError(err instanceof Error ? err.message : 'Failed to process logo image');
    }
  };

  const handleSaveOrganization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setIsSavingOrg(true);
    try {
      updateVendor(businessName, activeUser?.displayName || '', address, city, phoneWhatsapp);
      if (logoAction === 'replace') {
        updateAppSettings({ email: email.trim(), logoDataUrl: pendingLogoDataUrl });
      } else if (logoAction === 'remove') {
        updateAppSettings({ email: email.trim(), logoDataUrl: null });
      } else {
        updateAppSettings({ email: email.trim() });
      }
      if (!getAuthToken()) {
        await tryRestoreSession();
      }
      let syncedRemote = false;
      if (getAuthToken()) {
        try {
          const res = await apiUpdateTenant({
            businessName: businessName.trim(),
            address: address.trim(),
            phoneWhatsapp: phoneWhatsapp.trim(),
            email: email.trim(),
            city: city.trim(),
            ...(logoAction === 'replace'
              ? { logoDataUrl: pendingLogoDataUrl }
              : logoAction === 'remove'
              ? { logoDataUrl: null }
              : {}),
          });
          if (logoAction === 'replace' && pendingLogoDataUrl && res.tenant.logoKey) {
            cacheLogoDataUrlLocally(res.tenant.id, res.tenant.logoKey, pendingLogoDataUrl);
          } else if (logoAction === 'remove') {
            clearCachedLogo(res.tenant.id);
          }
          updateActiveTenantLocal(res.tenant);
          setLogoAction('unchanged');
          setPendingLogoDataUrl(null);
          syncedRemote = true;
        } catch (netErr) {
          if (!isNetworkOrGatewayError(netErr)) {
            throw netErr;
          }
        }
      }
      if (!syncedRemote && activeTenant) {
        updateActiveTenantLocal({
          ...activeTenant,
          businessName: businessName.trim(),
          address: address.trim(),
          phoneWhatsapp: phoneWhatsapp.trim(),
          email: email.trim(),
          city: city.trim(),
          ...(logoAction === 'replace'
            ? { logoDataUrl: pendingLogoDataUrl }
            : logoAction === 'remove'
            ? { logoKey: null, logoUrl: null, logoDataUrl: null }
            : {}),
        });
      }
      setIsSavedProfile(true);
      notify(
        syncedRemote
          ? 'Organization profile & letterhead updated!'
          : 'Organization profile saved locally — reconnect online to sync.'
      );
      setTimeout(() => setIsSavedProfile(false), 3000);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update organization');
    } finally {
      setIsSavingOrg(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffError('');
    if (!newStaffDisplayName.trim() || !newStaffUsername.trim()) {
      setStaffError('Staff full name and username are required.');
      return;
    }
    if (!/^\d{4}$/.test(newStaffPin)) {
      setStaffError('Initial temporary PIN must be 4 numeric digits.');
      return;
    }

    setIsCreatingStaff(true);
    try {
      // 1. Automatically restore cloud session from HttpOnly cookie if memory token cleared on reload
      if (!getAuthToken()) {
        const restored = await tryRestoreSession();
        if (restored.networkError) {
          setStaffError('Cannot reach the server right now. Check your internet connection and tap Create Account again.');
          return;
        }
        if (restored.ok && restored.data) {
          await setActiveSession(restored.data.tenant, restored.data.user);
        }
      }

      // 2. If cookie session was unavailable (e.g., offline sign-in or legacy browser session), authenticate inline with Admin PIN
      if (!getAuthToken()) {
        if (/^\d{4}$/.test(adminConfirmPin) && activeTenant && activeUser) {
          const authRes = await apiLogin({
            workspaceIdentifier: activeTenant.workspaceCode,
            username: activeUser.username,
            pin: adminConfirmPin,
          });
          await setActiveSession(authRes.tenant, authRes.user, adminConfirmPin);
          setAdminConfirmPin('');
          setShowAdminPinForCreate(false);
        } else {
          setShowAdminPinForCreate(true);
          setStaffError('Enter your 4-digit Admin PIN below once to confirm and create this staff account.');
          return;
        }
      }

      const res = await apiCreateUser({
        username: newStaffUsername.trim(),
        displayName: newStaffDisplayName.trim(),
        role: newStaffRole,
        pin: newStaffPin,
      });
      setStaffUsersLocal([...staffUsers, res.user]);
      setCreatedStaffCreds({
        displayName: res.user.displayName,
        username: res.user.username,
        pin: newStaffPin,
        role: res.user.role,
      });
      setNewStaffDisplayName('');
      setNewStaffUsername('');
      setNewStaffPin('');
      setAdminConfirmPin('');
      setShowAdminPinForCreate(false);
      setShowAddStaff(false);
      notify(`Created ${res.user.role.replace('_', ' ')} account @${res.user.username}!`);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        clearAuthToken();
        setShowAdminPinForCreate(true);
        setStaffError('Enter your 4-digit Admin PIN below to refresh your session and create this user.');
      } else if (isNetworkOrGatewayError(err)) {
        setStaffError('Network error reaching server. Verify you are connected online and try again.');
      } else {
        setStaffError(err instanceof Error ? err.message : 'Failed to create staff user');
      }
    } finally {
      setIsCreatingStaff(false);
    }
  };

  const handleCopyStaffInvite = async () => {
    if (!createdStaffCreds || !activeTenant) return;
    const text = [
      `${activeTenant.businessName} — Staff Login`,
      `Workspace Code: ${activeTenant.workspaceCode}`,
      `Username: ${createdStaffCreds.username}`,
      `Temporary PIN: ${createdStaffCreds.pin}`,
      `Role: ${createdStaffCreds.role === 'supervisor' ? 'Supervisor' : createdStaffCreds.role === 'admin' ? 'Admin' : 'Sales Rep'}`,
      `(You will be asked to choose a new secret 4-digit PIN on first sign-in.)`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      notify('Staff login credentials copied!');
    } catch {
      notify('Credentials ready to share.');
    }
  };

  const handleChangeStaffRole = async (userId: string, nextRole: UserRole) => {
    try {
      const res = await apiUpdateUser(userId, { role: nextRole });
      setStaffUsersLocal(staffUsers.map((u) => (u.id === userId ? res.user : u)));
      notify(`Updated ${res.user.displayName} to ${nextRole.replace('_', ' ')}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update role');
    }
  };

  const handleToggleStaffActive = async (userId: string, currentlyActive: boolean) => {
    try {
      const res = await apiUpdateUser(userId, { isActive: !currentlyActive });
      setStaffUsersLocal(staffUsers.map((u) => (u.id === userId ? res.user : u)));
      notify(res.user.isActive ? `${res.user.displayName} activated` : `${res.user.displayName} deactivated`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update staff status');
    }
  };

  const handleResetStaffPin = async (userId: string) => {
    if (!/^\d{4}$/.test(resetPinValue)) {
      notify('Reset PIN must be 4 numeric digits.');
      return;
    }
    try {
      const res = await apiUpdateUser(userId, { resetPin: resetPinValue });
      setStaffUsersLocal(staffUsers.map((u) => (u.id === userId ? res.user : u)));
      setResetTargetId(null);
      setResetPinValue('');
      notify(`Temporary PIN reset for ${res.user.displayName}. Staff must change it on next login.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reset PIN');
    }
  };

  const handleApproveReq = async (reqId: string) => {
    setProcessingReqId(reqId);
    try {
      await apiApproveEditRequest(reqId, reviewNotesMap[reqId]);
      await syncWithServer();
      notify('Supervisor edit request approved and applied!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to approve request');
    } finally {
      setProcessingReqId(null);
    }
  };

  const handleRejectReq = async (reqId: string) => {
    setProcessingReqId(reqId);
    try {
      await apiRejectEditRequest(reqId, reviewNotesMap[reqId]);
      await syncWithServer();
      notify('Edit request rejected.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reject request');
    } finally {
      setProcessingReqId(null);
    }
  };

  const handleToggleAuditLogs = async () => {
    const nextOpen = !showAuditLogs;
    setShowAuditLogs(nextOpen);
    if (nextOpen && getAuthToken() && navigator.onLine) {
      setLoadingAudit(true);
      try {
        const res = await apiGetAuditLogs();
        setAuditLogsLocal(res.logs);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to fetch audit log');
      } finally {
        setLoadingAudit(false);
      }
    }
  };

  const handleRunRetention = async () => {
    if (!isAdmin || runningRetention) return;
    if (!getAuthToken()) {
      await tryRestoreSession();
    }
    if (!getAuthToken() || !navigator.onLine) {
      notify('Online Admin session required to archive and prune logs.');
      return;
    }
    setRunningRetention(true);
    try {
      const report = await apiRunRetentionMaintenance();
      notify(
        `Retention complete: archived ${report.archiveKeys.length} batch(es), pruned ${report.deletedNotifications} old alerts & ${report.deletedAuditLogs} old audit logs.`
      );
      if (showAuditLogs) {
        const res = await apiGetAuditLogs();
        setAuditLogsLocal(res.logs);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to run retention maintenance');
    } finally {
      setRunningRetention(false);
    }
  };

  const handleChangeMySecretPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecretPinErr('');
    if (!/^\d{4}$/.test(currentSecretPin) || !/^\d{4}$/.test(newSecretPin)) {
      setSecretPinErr('Both Current and New PIN must be 4 digits.');
      return;
    }
    if (newSecretPin !== confirmSecretPin) {
      setSecretPinErr('New PIN and confirmation do not match.');
      return;
    }
    if (!getAuthToken()) {
      const restored = await tryRestoreSession();
      if (!restored.ok && !getAuthToken()) {
        setSecretPinErr('Unable to verify online session. Re-enter PIN in Sync Reconnect above.');
        return;
      }
    }
    setIsChangingSecretPin(true);
    try {
      const res = await apiChangePin({ currentPin: currentSecretPin, newPin: newSecretPin });
      if (activeTenant) {
        await setActiveSession(activeTenant, res.user, newSecretPin);
      }
      setCurrentSecretPin('');
      setNewSecretPin('');
      setConfirmSecretPin('');
      notify('Your secret 4-digit PIN has been updated!');
    } catch (err) {
      setSecretPinErr(err instanceof Error ? err.message : 'Failed to change PIN');
    } finally {
      setIsChangingSecretPin(false);
    }
  };

  const handleSaveNewDevicePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newDevicePin.length !== 4 || !/^\d+$/.test(newDevicePin)) {
      setDevicePinError('PIN must be exactly 4 numeric digits');
      return;
    }
    if (newDevicePin !== confirmDevicePin) {
      setDevicePinError('PINs do not match. Please re-enter.');
      return;
    }
    const hashed = await hashPin(newDevicePin);
    updateAppSettings({ pinHash: hashed, isPinEnabled: true });
    setIsPinModalOpen(false);
    setNewDevicePin('');
    setConfirmDevicePin('');
    setDevicePinError('');
    notify('Device quick-lock screen activated.');
  };

  const handleToggleDevicePin = () => {
    if (settings.isPinEnabled) {
      updateAppSettings({ isPinEnabled: false });
    } else if (settings.pinHash) {
      updateAppSettings({ isPinEnabled: true });
    } else {
      setIsPinModalOpen(true);
    }
  };

  const handleLogout = () => {
    void apiLogout();
    clearActiveSession();
    onLogout?.();
  };

  const handleDeleteCompanyWorkspace = async () => {
    if (!isAdmin || !activeTenant) return;
    setDeleteWorkspaceError('');

    if (!navigator.onLine) {
      setDeleteWorkspaceError(
        'Connect to the internet first to permanently delete your workspace and staff from the server.'
      );
      return;
    }

    setIsDeletingWorkspace(true);
    try {
      if (!getAuthToken()) {
        const restored = await tryRestoreSession();
        if (restored.networkError) {
          setDeleteWorkspaceError(
            'Unable to reach the server right now. Check your internet connection and try again.'
          );
          return;
        }
      }

      await apiDeleteTenant();
      const tenantId = activeTenant.id;
      setConfirmDeleteWorkspaceStep(false);
      wipeTenantLocalData(tenantId);
      onToast?.('Workspace deleted permanently.');
      onLogout?.();
    } catch (err) {
      if (isNetworkOrGatewayError(err)) {
        setDeleteWorkspaceError(
          'Connect to the internet first to permanently delete your workspace and staff from the server.'
        );
      } else {
        setDeleteWorkspaceError(
          err instanceof Error
            ? err.message
            : 'Unable to delete workspace right now. Reconnect sync with your Admin PIN above and try again.'
        );
      }
    } finally {
      setIsDeletingWorkspace(false);
    }
  };

  const needsCloudReconnect = Boolean(activeUser && syncState.isOnline && !hasCloudToken);

  const roleBadgeClass =
    userRole === 'admin'
      ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
      : userRole === 'supervisor'
      ? 'bg-amber-100 text-amber-900 border-amber-200'
      : 'bg-emerald-100 text-emerald-800 border-emerald-200';

  const roleLabel =
    userRole === 'admin' ? t.roleAdmin : userRole === 'supervisor' ? t.roleSupervisor : t.roleSalesRep;

  const pendingEditRequests = editRequests.filter((r) => r.status === 'pending');

  return (
    <div className="space-y-4 pb-12" id="settings-view-container">
      {backupToast && (
        <div className="p-3 bg-emerald-600 text-white rounded-2xl text-xs font-bold flex items-center gap-2 shadow-lg">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{backupToast}</span>
        </div>
      )}

      {/* Workspace Session & Cloud Sync Card (All Roles) */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="workspace-session-card">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-black text-sm text-slate-900 truncate">
                {activeTenant?.businessName || 'Local Workspace'}
              </h3>
              <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border uppercase ${roleBadgeClass}`}>
                {roleLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Signed in as <span className="font-bold text-slate-800">{activeUser?.displayName}</span> (@{activeUser?.username})
            </p>
          </div>

          {activeTenant?.workspaceCode && (
            <button
              type="button"
              onClick={handleCopyWorkspaceCode}
              className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 rounded-xl text-[11px] font-mono font-black flex items-center gap-1 shrink-0"
              title="Copy Business Workspace Code"
            >
              <span>{activeTenant.workspaceCode}</span>
              {copiedCode ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            </button>
          )}
        </div>

        {/* Cloud Sync Reconnect Prompt (when session restored from offline storage without memory Bearer token) */}
        {needsCloudReconnect && (
          <form
            onSubmit={handleReconnectCloud}
            className="p-3 bg-amber-50 border border-amber-200 rounded-2xl space-y-2"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
              <KeyRound className="w-3.5 h-3.5 text-amber-700" />
              <span>Re-enter your 4-digit PIN to sync with D1 Cloud Server</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={reconnectPin}
                onChange={(e) => setReconnectPin(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                className="w-24 px-3 py-1.5 bg-white border border-amber-300 rounded-xl text-center font-mono font-black text-sm tracking-widest text-slate-900"
              />
              <button
                type="submit"
                disabled={isReconnecting}
                className="flex-1 py-1.5 px-3 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold disabled:opacity-60"
              >
                {isReconnecting ? 'Connecting...' : 'Reconnect Sync'}
              </button>
            </div>
            {reconnectErr && <p className="text-[11px] font-bold text-rose-700">{reconnectErr}</p>}
          </form>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            id="manual-sync-btn"
            onClick={handleManualSync}
            disabled={syncState.status === 'syncing'}
            className="flex-1 py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncState.status === 'syncing' ? 'animate-spin' : ''}`} />
            <span>
              {syncState.status === 'syncing'
                ? 'Syncing...'
                : `${t.syncNow}${syncState.pendingCount > 0 ? ` (${syncState.pendingCount})` : ''}`}
            </span>
          </button>

          <button
            type="button"
            id="switch-user-logout-btn"
            onClick={handleLogout}
            className="py-2.5 px-3.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t.logoutSwitchUser}</span>
          </button>
        </div>

        {syncState.lastSyncedAt && (
          <p className="text-[10px] text-slate-400 text-center">
            Last synced: {new Date(syncState.lastSyncedAt).toLocaleTimeString()} • Pending offline queue: {syncState.pendingCount}
          </p>
        )}
      </div>

      {/* ADMIN ONLY: Organization / Business Management */}
      {isAdmin && (
        <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="profile-card">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Store className="w-5 h-5 text-indigo-700" />
              <h3 className="font-bold text-sm text-slate-900">{t.businessProfile}</h3>
            </div>
            <span className="text-[10px] font-bold text-slate-400">Tenant ID: {activeTenant?.id}</span>
          </div>

          <form onSubmit={handleSaveOrganization} className="space-y-3">
            {/* Company Logo Upload & Live Letterhead Preview */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5" id="company-logo-upload-box">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  {logoPreviewSrc ? (
                    <img
                      src={logoPreviewSrc}
                      alt="Company Logo Preview"
                      className="w-12 h-12 rounded-xl object-contain bg-white border border-slate-300 p-1 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-white border border-dashed border-slate-300 text-slate-400 flex items-center justify-center shrink-0">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-slate-800 block">{t.companyLogo}</span>
                    <span className="text-[10px] text-slate-500 block">
                      Stored in R2 object storage • Printed on all PDF Documents
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <label
                    htmlFor="company-logo-input"
                    className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{logoPreviewSrc ? 'Change' : 'Upload'}</span>
                  </label>
                  <input
                    id="company-logo-input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />
                  {logoPreviewSrc && (
                    <button
                      type="button"
                      id="clear-company-logo-btn"
                      onClick={() => {
                        setPendingLogoDataUrl(null);
                        setLogoAction('remove');
                      }}
                      className="px-2 py-1.5 bg-white border border-slate-300 text-slate-600 hover:text-rose-600 rounded-xl text-[11px] font-bold"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              {logoUploadError && (
                <p className="text-[11px] font-bold text-rose-700">{logoUploadError}</p>
              )}

              {/* Letterhead Preview Strip */}
              <div className="p-2.5 bg-white rounded-xl border border-indigo-100 text-[11px] text-slate-600">
                <span className="text-[9px] font-black uppercase tracking-wider text-indigo-600 block mb-0.5">
                  Letterhead Preview
                </span>
                <div className="font-black text-slate-900 uppercase text-xs">
                  {businessName || resolveCompanyBrand(activeTenant, settings).businessName}
                </div>
                <div className="text-[10px] text-slate-500 flex flex-wrap gap-x-2">
                  {[address, city].filter(Boolean).join(', ') && (
                    <span>{[address, city].filter(Boolean).join(', ')}</span>
                  )}
                  {phoneWhatsapp && <span>• Tel: {phoneWhatsapp}</span>}
                  {email && <span>• {email}</span>}
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {t.businessName}
              </label>
              <input
                type="text"
                id="business-name-input"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g. Tendai's Fresh Produce & Grocery"
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {t.ownerPhone}
                </label>
                <div className="relative">
                  <input
                    type="tel"
                    id="owner-phone-input"
                    value={phoneWhatsapp}
                    onChange={(e) => setPhoneWhatsapp(e.target.value)}
                    placeholder="e.g. +263 77 123 4567"
                    className="w-full pl-9 pr-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {t.businessEmail}
                </label>
                <div className="relative">
                  <input
                    type="email"
                    id="business-email-input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="e.g. accounts@company.co.zw"
                    className="w-full pl-9 pr-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {t.businessAddress}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    id="business-address-input"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g. Stand 45, Mbare Market"
                    className="w-full pl-9 pr-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {t.businessCity}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    id="business-city-input"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Harare, Bulawayo, Mutare"
                    className="w-full pl-9 pr-3.5 py-2.5 border border-slate-300 rounded-xl text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              {isSavedProfile ? (
                <span className="text-xs font-bold text-emerald-600 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Saved & Synced!
                </span>
              ) : (
                <span className="text-[11px] text-slate-400">Printed on Receipts, Invoices, Quotations & PDFs</span>
              )}

              <button
                type="submit"
                id="save-profile-btn"
                disabled={isSavingOrg}
                className="py-2 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl transition-colors disabled:opacity-60"
              >
                {isSavingOrg ? 'Saving...' : 'Save Business'}
              </button>
            </div>
          </form>

          {/* Reset / Delete Company Workspace Subsection */}
          <div className="pt-3 mt-2 border-t border-rose-200/80 space-y-2.5" id="delete-workspace-subsection">
            {!confirmDeleteWorkspaceStep ? (
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 p-3 bg-rose-50/70 border border-rose-200 rounded-2xl">
                <div>
                  <h4 className="text-xs font-black text-rose-950 uppercase tracking-tight">
                    {t.deleteWorkspace}
                  </h4>
                  <p className="text-[11px] text-rose-800">
                    Permanently erase this business, all staff accounts, and all records
                  </p>
                </div>
                <button
                  type="button"
                  id="delete-workspace-trigger-btn"
                  onClick={() => {
                    setConfirmDeleteWorkspaceStep(true);
                    setDeleteWorkspaceError('');
                  }}
                  className="py-2 px-3.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 shrink-0 shadow-xs"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t.deleteWorkspace}</span>
                </button>
              </div>
            ) : (
              <div
                className="p-4 bg-rose-50 border-2 border-rose-500 rounded-2xl space-y-3"
                id="delete-workspace-confirm-box"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <p className="text-xs font-bold text-rose-800 leading-relaxed">
                    Are you sure you need to delete this workspace or business with all its staff, users, transactions and assets? This action is irreversible.
                  </p>
                </div>

                {deleteWorkspaceError && (
                  <div className="p-2.5 bg-white border border-rose-300 rounded-xl text-[11px] font-bold text-rose-700">
                    {deleteWorkspaceError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    id="confirm-delete-workspace-btn"
                    disabled={isDeletingWorkspace}
                    onClick={handleDeleteCompanyWorkspace}
                    className="flex-1 py-2.5 px-4 bg-rose-700 hover:bg-rose-800 text-white font-black text-xs rounded-xl transition-colors disabled:opacity-60"
                  >
                    {isDeletingWorkspace ? 'Deleting Workspace...' : 'Confirm-Delete'}
                  </button>
                  <button
                    type="button"
                    id="cancel-delete-workspace-btn"
                    disabled={isDeletingWorkspace}
                    onClick={() => {
                      setConfirmDeleteWorkspaceStep(false);
                      setDeleteWorkspaceError('');
                    }}
                    className="flex-1 py-2.5 px-4 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold text-xs rounded-xl transition-colors disabled:opacity-60"
                  >
                    Cancel-Go back
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ADMIN ONLY: Staff Credentials & Role Management */}
      {isAdmin && (
        <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="staff-management-card">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-5 h-5 text-indigo-700 shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h3 className="font-bold text-sm text-slate-900">{t.staffManagement}</h3>
                  <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                    {staffUsers.length} User{staffUsers.length !== 1 ? 's' : ''}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  All staff names, roles & credentials in {activeTenant?.businessName || 'workspace'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {syncState.isOnline && (
                <button
                  type="button"
                  onClick={() => {
                    apiListUsers()
                      .then((res) => {
                        if (res.users) setStaffUsersLocal(res.users);
                        notify(`Loaded ${res.users.length} workspace users.`);
                      })
                      .catch((err) => {
                        notify(err instanceof Error ? err.message : 'Could not refresh roster right now.');
                      });
                  }}
                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl"
                  title="Refresh Staff Roster"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                id="toggle-add-staff-btn"
                onClick={() => {
                  const next = !showAddStaff;
                  setShowAddStaff(next);
                  setStaffError('');
                  if (next && !getAuthToken()) {
                    void tryRestoreSession();
                  }
                }}
                className="py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{t.addStaffMember}</span>
              </button>
            </div>
          </div>

          {/* Newly created credentials share box */}
          {createdStaffCreds && activeTenant && (
            <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-2xl space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-black text-emerald-950">
                  Staff Credentials Ready for {createdStaffCreds.displayName}
                </span>
                <button
                  type="button"
                  onClick={handleCopyStaffInvite}
                  className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg font-bold text-[11px] flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" /> Copy Login Info
                </button>
              </div>
              <div className="font-mono text-[11px] text-emerald-900 bg-white/80 p-2 rounded-xl border border-emerald-200">
                Workspace: <strong>{activeTenant.workspaceCode}</strong> • Username: <strong>{createdStaffCreds.username}</strong> • Temp PIN: <strong>{createdStaffCreds.pin}</strong>
              </div>
              <p className="text-[10px] text-emerald-800">
                Staff member will be prompted to set their own secret 4-digit PIN on first login.
              </p>
            </div>
          )}

          {/* Create Staff Form */}
          {showAddStaff && (
            <form onSubmit={handleCreateStaff} className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5">
              {staffError && (
                <div className="p-2 bg-rose-100 border border-rose-300 text-rose-800 rounded-xl text-xs font-bold">
                  {staffError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Full Name *</label>
                  <input
                    type="text"
                    id="staff-display-name-input"
                    value={newStaffDisplayName}
                    onChange={(e) => setNewStaffDisplayName(e.target.value)}
                    placeholder="e.g. Chipo Ncube"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Username *</label>
                  <input
                    type="text"
                    id="staff-username-input"
                    value={newStaffUsername}
                    onChange={(e) => setNewStaffUsername(e.target.value.toLowerCase().replace(/\s+/g, ''))}
                    placeholder="e.g. chipo1"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Assign Role *</label>
                  <select
                    id="staff-role-select"
                    value={newStaffRole}
                    onChange={(e) => setNewStaffRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
                  >
                    <option value="sales_rep">Sales Rep (Immutable)</option>
                    <option value="supervisor">Supervisor (Reverse & Req Edit)</option>
                    <option value="admin">Admin (Full Control)</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Initial 4-Digit PIN *</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    id="staff-temp-pin-input"
                    value={newStaffPin}
                    onChange={(e) => setNewStaffPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="e.g. 1234"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-center tracking-widest text-slate-900"
                  />
                </div>
              </div>

              {showAdminPinForCreate && !hasCloudToken && (
                <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-xl space-y-1.5">
                  <label className="text-[11px] font-bold text-amber-950 block">
                    Confirm Your Admin 4-Digit PIN (One-Time Online Unlock) *
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    id="staff-admin-confirm-pin-input"
                    value={adminConfirmPin}
                    onChange={(e) => setAdminConfirmPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="••••"
                    className="w-32 px-3 py-1.5 bg-white border border-amber-300 rounded-lg text-xs font-mono font-black text-center tracking-widest text-slate-900"
                  />
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddStaff(false)}
                  className="flex-1 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  id="create-staff-submit-btn"
                  disabled={isCreatingStaff}
                  className="flex-2 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold disabled:opacity-60"
                >
                  {isCreatingStaff ? 'Creating...' : 'Create Account'}
                </button>
              </div>
            </form>
          )}

          {/* Staff Directory */}
          <div className="space-y-2">
            {staffUsers.map((member) => {
              const isSelf = member.id === activeUser?.id;
              return (
                <div
                  key={member.id}
                  className={`p-3 rounded-2xl border space-y-2 ${
                    member.isActive ? 'bg-slate-50/80 border-slate-200' : 'bg-rose-50/40 border-rose-200 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-xs text-slate-900">{member.displayName}</span>
                        <span className="text-[11px] font-mono text-slate-500">@{member.username}</span>
                        {isSelf && (
                          <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                            YOU
                          </span>
                        )}
                        {member.mustChangePin && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                            PIN Change Required
                          </span>
                        )}
                        {!member.isActive && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800">
                            DEACTIVATED
                          </span>
                        )}
                      </div>
                    </div>

                    <select
                      value={member.role}
                      disabled={isSelf}
                      onChange={(e) => handleChangeStaffRole(member.id, e.target.value as UserRole)}
                      className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-[11px] font-bold text-slate-800 disabled:opacity-60"
                      title="Promote or demote user role"
                    >
                      <option value="sales_rep">Sales Rep</option>
                      <option value="supervisor">Supervisor</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>

                  {!isSelf && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                      {resetTargetId === member.id ? (
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={4}
                            value={resetPinValue}
                            onChange={(e) => setResetPinValue(e.target.value.replace(/\D/g, ''))}
                            placeholder="New 4-digit PIN"
                            className="w-28 px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono text-center"
                          />
                          <button
                            type="button"
                            onClick={() => handleResetStaffPin(member.id)}
                            className="px-2.5 py-1 bg-indigo-600 text-white rounded-lg text-[11px] font-bold"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetId(null);
                              setResetPinValue('');
                            }}
                            className="px-2 py-1 text-slate-500 text-[11px] font-bold"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setResetTargetId(member.id);
                            setResetPinValue('');
                          }}
                          className="text-[11px] font-bold text-indigo-700 hover:underline flex items-center gap-1"
                        >
                          <KeyRound className="w-3 h-3" /> Reset PIN
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleToggleStaffActive(member.id, member.isActive)}
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg ${
                          member.isActive
                            ? 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                            : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        {member.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUPERVISOR & ADMIN: Edit Requests & Approvals Queue */}
      {isSupervisorOrAdmin && (
        <div
          id="approvals-section"
          className={`bg-white p-4 rounded-3xl border shadow-2xs space-y-3 ${
            targetSection === 'approvals' ? 'border-amber-500 ring-2 ring-amber-400/30' : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-amber-600" />
              <div>
                <h3 className="font-bold text-sm text-slate-900">{t.pendingApprovals}</h3>
                <p className="text-[11px] text-slate-500">
                  {isAdmin
                    ? 'Review and approve or reject Supervisor transaction edit requests'
                    : 'Track status of edit requests submitted for Admin approval'}
                </p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">
              {pendingEditRequests.length} Pending
            </span>
          </div>

          {editRequests.length === 0 ? (
            <div className="p-3 bg-slate-50 rounded-2xl text-xs text-slate-500 text-center">
              No supervisor edit requests submitted yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {editRequests.slice(0, 12).map((req) => (
                <div
                  key={req.id}
                  className={`p-3 rounded-2xl border space-y-2 ${
                    req.status === 'pending'
                      ? 'bg-amber-50/60 border-amber-300'
                      : req.status === 'approved'
                      ? 'bg-emerald-50/40 border-emerald-200'
                      : 'bg-rose-50/40 border-rose-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Requested by {req.requestedByName}
                    </span>
                    <span
                      className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                        req.status === 'pending'
                          ? 'bg-amber-200 text-amber-950'
                          : req.status === 'approved'
                          ? 'bg-emerald-200 text-emerald-950'
                          : 'bg-rose-200 text-rose-950'
                      }`}
                    >
                      {req.status}
                    </span>
                  </div>

                  <p className="text-xs text-slate-700">
                    <strong>Reason:</strong> {req.reason}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-[11px] bg-white/80 p-2 rounded-xl border border-slate-200">
                    <div>
                      <span className="text-slate-400 block font-bold">Original</span>
                      <span className="font-mono font-bold text-slate-700">
                        {txMap.get(req.transactionId) ? formatUsd(txMap.get(req.transactionId)!.amountUsd) : '—'}
                      </span>
                      <span className="block truncate text-slate-500">
                        {txMap.get(req.transactionId)?.description || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-indigo-600 block font-bold">Proposed</span>
                      <span className="font-mono font-black text-indigo-800">
                        {formatUsd(req.proposedAmountUsd)} ({req.proposedPaymentMethod.toUpperCase()})
                      </span>
                      <span className="block truncate text-slate-700">{req.proposedDescription || '—'}</span>
                    </div>
                  </div>

                  {req.reviewNotes && (
                    <p className="text-[11px] text-slate-600 italic">
                      Admin Note: {req.reviewNotes}
                    </p>
                  )}

                  {isAdmin && req.status === 'pending' && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={reviewNotesMap[req.id] || ''}
                        onChange={(e) =>
                          setReviewNotesMap((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        placeholder="Optional review note..."
                        className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={processingReqId === req.id}
                          onClick={() => handleApproveReq(req.id)}
                          className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> {t.approve}
                        </button>
                        <button
                          type="button"
                          disabled={processingReqId === req.id}
                          onClick={() => handleRejectReq(req.id)}
                          className="flex-1 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1"
                        >
                          <XCircle className="w-3.5 h-3.5" /> {t.reject}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ALL ROLES: Self-Service Change My Secret 4-Digit PIN */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="change-secret-pin-card">
        <div className="flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-indigo-700" />
          <div>
            <h3 className="font-bold text-sm text-slate-900">{t.changeSecretPinTitle}</h3>
            <p className="text-xs text-slate-500">Update your personal 4-digit staff login PIN</p>
          </div>
        </div>

        <form onSubmit={handleChangeMySecretPin} className="space-y-2.5">
          {secretPinErr && (
            <div className="p-2 bg-rose-100 border border-rose-300 text-rose-800 rounded-xl text-xs font-bold">
              {secretPinErr}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={currentSecretPin}
              onChange={(e) => setCurrentSecretPin(e.target.value.replace(/\D/g, ''))}
              placeholder="Current"
              className="px-2.5 py-2 border border-slate-300 rounded-xl text-center font-mono font-bold text-sm text-slate-900"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={newSecretPin}
              onChange={(e) => setNewSecretPin(e.target.value.replace(/\D/g, ''))}
              placeholder="New PIN"
              className="px-2.5 py-2 border border-slate-300 rounded-xl text-center font-mono font-bold text-sm text-slate-900"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={confirmSecretPin}
              onChange={(e) => setConfirmSecretPin(e.target.value.replace(/\D/g, ''))}
              placeholder="Confirm"
              className="px-2.5 py-2 border border-slate-300 rounded-xl text-center font-mono font-bold text-sm text-slate-900"
            />
          </div>

          <button
            type="submit"
            disabled={isChangingSecretPin}
            className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold disabled:opacity-60"
          >
            {isChangingSecretPin ? 'Updating PIN...' : 'Update My Secret PIN'}
          </button>
        </form>
      </div>

      {/* Language Selector (All Roles) */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="language-card">
        <div className="flex items-center gap-2">
          <Globe className="w-5 h-5 text-slate-700" />
          <h3 className="font-bold text-sm text-slate-900">{t.language}</h3>
        </div>

        <div className="grid grid-cols-3 gap-2" id="language-selector-buttons">
          <button
            type="button"
            id="lang-btn-en"
            onClick={() => onLanguageChange('en')}
            className={`p-3 rounded-2xl border text-center transition-all ${
              currentLanguage === 'en'
                ? 'bg-indigo-600 text-white border-indigo-600 font-bold shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="text-xs block font-bold">English</span>
            <span className="text-[10px] opacity-75">Default</span>
          </button>

          <button
            type="button"
            id="lang-btn-sn"
            onClick={() => onLanguageChange('sn')}
            className={`p-3 rounded-2xl border text-center transition-all ${
              currentLanguage === 'sn'
                ? 'bg-indigo-600 text-white border-indigo-600 font-bold shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="text-xs block font-bold">ChiShona</span>
            <span className="text-[10px] opacity-75">Shona</span>
          </button>

          <button
            type="button"
            id="lang-btn-nd"
            onClick={() => onLanguageChange('nd')}
            className={`p-3 rounded-2xl border text-center transition-all ${
              currentLanguage === 'nd'
                ? 'bg-indigo-600 text-white border-indigo-600 font-bold shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="text-xs block font-bold">isiNdebele</span>
            <span className="text-[10px] opacity-75">Ndebele</span>
          </button>
        </div>
      </div>

      {/* Quick Device Screen Lock Toggle */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="pin-lock-card">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="w-5 h-5 text-slate-700" />
            <div>
              <h3 className="font-bold text-sm text-slate-900">{t.pinLock}</h3>
              <p className="text-xs text-slate-500">{t.pinLockDescription}</p>
            </div>
          </div>

          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              id="pin-toggle-checkbox"
              checked={settings.isPinEnabled}
              onChange={handleToggleDevicePin}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-amber-600"></div>
          </label>
        </div>

        {settings.isPinEnabled && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between text-xs">
            <span className="text-amber-950 font-medium">Device screen lock is active on resume.</span>
            <button
              type="button"
              id="change-pin-btn"
              onClick={() => setIsPinModalOpen(true)}
              className="font-bold text-amber-900 underline"
            >
              Change Device Lock PIN
            </button>
          </div>
        )}
      </div>

      {/* PWA Native App Installation Section with 3D Ledger Icon */}
      <div className="bg-gradient-to-br from-indigo-900 to-indigo-950 p-4 sm:p-5 rounded-3xl text-white shadow-md space-y-3.5 border border-indigo-700/80" id="pwa-install-card">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img
              src="/icon-192.png"
              alt="Pocket Ledger 3D Icon"
              className="w-11 h-11 rounded-2xl shadow-md border border-indigo-400/40 object-cover bg-white"
            />
            <div>
              <h3 className="font-black text-sm text-white">Install PocketLedger App (PWA)</h3>
              <p className="text-[11px] text-indigo-200">
                {isDesktop
                  ? 'Standalone desktop window with instant offline access'
                  : 'Offline-first native phone experience'}
              </p>
            </div>
          </div>

          {isInstalled ? (
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> Installed
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-black uppercase tracking-wider">
              Ready
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 text-center text-[10px] py-1 border-y border-indigo-800/80">
          <div className="p-1.5 rounded-xl bg-indigo-800/40">
            <WifiOff className="w-3.5 h-3.5 mx-auto mb-1 text-emerald-400" />
            <span className="font-bold text-slate-100 block">Offline Sync</span>
            <span className="text-indigo-300 text-[9px]">Auto D1 cloud</span>
          </div>
          <div className="p-1.5 rounded-xl bg-indigo-800/40">
            <Sparkles className="w-3.5 h-3.5 mx-auto mb-1 text-amber-400" />
            <span className="font-bold text-slate-100 block">1-Tap Launch</span>
            <span className="text-indigo-300 text-[9px]">
              {isDesktop ? 'Desktop & Dock' : 'Home screen'}
            </span>
          </div>
          <div className="p-1.5 rounded-xl bg-indigo-800/40">
            <ShieldCheck className="w-3.5 h-3.5 mx-auto mb-1 text-blue-400" />
            <span className="font-bold text-slate-100 block">RBAC Isolated</span>
            <span className="text-indigo-300 text-[9px]">Multi-tenant</span>
          </div>
        </div>

        {!isInstalled && (
          <button
            type="button"
            id="install-pwa-settings-btn"
            onClick={async () => {
              if (isIOS || !isInstallable) {
                setShowIosGuide(true);
              } else {
                await promptInstall();
              }
            }}
            className="w-full py-3 px-4 bg-emerald-500 hover:bg-emerald-600 text-white rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-sm border-b-2 border-emerald-700"
          >
            <Download className="w-4 h-4 stroke-[2.5]" />
            <span>
              {isInstallable
                ? isDesktop
                  ? 'Install Desktop App Now'
                  : 'Install Native App Now'
                : isIOS
                ? 'How to Install on iPhone'
                : 'Install on Device'}
            </span>
          </button>
        )}
      </div>

      {/* ADMIN ONLY: Security Audit Log */}
      {isAdmin && (
        <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3" id="audit-log-card">
          <button
            type="button"
            onClick={handleToggleAuditLogs}
            className="w-full flex items-center justify-between text-left"
          >
            <div className="flex items-center gap-2">
              <History className="w-5 h-5 text-slate-700" />
              <div>
                <h3 className="font-bold text-sm text-slate-900">Security & RBAC Audit Log</h3>
                <p className="text-xs text-slate-500">Track role changes, reversals, approvals & PIN resets</p>
              </div>
            </div>
            <span className="text-xs font-bold text-indigo-600">
              {showAuditLogs ? 'Hide' : 'View Log'}
            </span>
          </button>

          {showAuditLogs && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2 pb-1">
                <span className="text-[10px] font-semibold text-slate-500">
                  Retention policy: 90d alerts, 180d audit logs archived to R2
                </span>
                <button
                  type="button"
                  id="run-retention-maintenance-btn"
                  onClick={handleRunRetention}
                  disabled={runningRetention}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 text-indigo-700 border border-slate-200 text-[10px] font-bold disabled:opacity-50 shrink-0"
                >
                  {runningRetention ? 'Archiving...' : 'Archive & Prune Old Logs'}
                </button>
              </div>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {loadingAudit ? (
                  <p className="text-xs text-slate-400 text-center py-3">Loading audit events...</p>
                ) : auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-3">No audit events synced yet.</p>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="p-2 bg-slate-50 rounded-xl border border-slate-200 text-[11px]">
                      <div className="flex items-center justify-between font-bold text-slate-800">
                        <span>{log.action.replace(/_/g, ' ')}</span>
                        <span className="text-[10px] text-slate-400">{formatDate(log.created_at)}</span>
                      </div>
                      <p className="text-slate-600 mt-0.5">
                        Actor: {log.actor_name || log.actor_user_id} • {log.details || log.target_type}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ADMIN ONLY: Danger Zone (Inline Confirmation) */}
      {isAdmin && (
        <div className="bg-rose-50/70 p-4 rounded-3xl border border-rose-200 shadow-2xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold text-rose-950">Local Device Cache Reset</h4>
              <p className="text-[11px] text-rose-800">
                Clears cached offline records on this browser only
              </p>
            </div>

            {!confirmClearStep ? (
              <button
                type="button"
                id="clear-all-data-btn"
                onClick={() => setConfirmClearStep(true)}
                className="py-2 px-3 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl flex items-center gap-1 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Reset Cache
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmClearStep(false)}
                  className="py-1.5 px-2.5 bg-white border border-slate-300 text-slate-700 font-bold text-xs rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearEntireDatabase();
                    setConfirmClearStep(false);
                    notify('Local device cache cleared.');
                  }}
                  className="py-1.5 px-3 bg-rose-700 text-white font-bold text-xs rounded-xl"
                >
                  Confirm Clear
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* iOS / Browser Install Guide Modal */}
      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          id="ios-settings-guide-modal"
        >
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <img src="/icon-192.png" alt="App Icon" className="w-9 h-9 rounded-xl" />
                <div>
                  <h3 className="font-black text-slate-900 text-sm">Install PocketLedger</h3>
                  <p className="text-[11px] text-slate-500">Add to your phone or desktop home screen</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200 text-xs text-slate-700">
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <div>
                  Tap the browser menu or <strong className="text-indigo-900">Share</strong> button (
                  <Share className="w-3.5 h-3.5 inline text-blue-600 -mt-0.5" />).
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-black text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <div>
                  Select <strong className="text-indigo-900">"Add to Home Screen"</strong> or{' '}
                  <strong className="text-indigo-900">"Install App"</strong>.
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs uppercase tracking-wider rounded-2xl"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* Set Device Lock PIN Modal */}
      {isPinModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          id="pin-setup-modal-backdrop"
        >
          <div className="bg-white w-full max-w-sm rounded-3xl p-5 border border-slate-200 shadow-2xl space-y-4">
            <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
              <Lock className="w-5 h-5 text-amber-600" />
              {t.setNewPin}
            </h3>

            {devicePinError && (
              <div className="p-2.5 bg-rose-100 border border-rose-300 text-rose-800 text-xs rounded-xl font-semibold">
                {devicePinError}
              </div>
            )}

            <form onSubmit={handleSaveNewDevicePin} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Enter 4-Digit Device Lock PIN
                </label>
                <input
                  type="password"
                  maxLength={4}
                  id="new-pin-input"
                  value={newDevicePin}
                  onChange={(e) => setNewDevicePin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-center text-xl font-mono tracking-widest text-slate-900"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Confirm 4-Digit PIN
                </label>
                <input
                  type="password"
                  maxLength={4}
                  id="confirm-pin-input"
                  value={confirmDevicePin}
                  onChange={(e) => setConfirmDevicePin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-center text-xl font-mono tracking-widest text-slate-900"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsPinModalOpen(false);
                    setNewDevicePin('');
                    setConfirmDevicePin('');
                    setDevicePinError('');
                  }}
                  className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  id="save-new-pin-btn"
                  className="flex-1 py-2.5 bg-amber-600 text-white font-bold text-xs rounded-xl hover:bg-amber-700"
                >
                  Set PIN
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

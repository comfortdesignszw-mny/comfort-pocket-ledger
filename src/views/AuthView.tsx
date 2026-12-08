/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Multi-Tenant Authentication, Admin Business Signup & Mandatory Staff PIN Change Screen
 */

import React, { useState } from 'react';
import {
  Building2,
  User,
  Lock,
  Phone,
  MapPin,
  LogIn,
  ShieldCheck,
  AlertCircle,
  KeyRound,
  LogOut,
  WifiOff,
  CheckCircle2,
  Mail,
} from 'lucide-react';
import type { SupportedLanguage, Tenant, StaffUser } from '../types';
import {
  apiLogin,
  apiLogout,
  apiSignupTenant,
  apiChangePin,
  isNetworkOrGatewayError,
} from '../db/api';
import {
  getLastWorkspaceHint,
  setActiveSession,
  verifyOfflineLogin,
  clearActiveSession,
} from '../db/storage';
import { syncWithServer } from '../db/sync';
import type { Translations } from '../i18n/translations';

interface AuthViewProps {
  t: Translations;
  currentLanguage: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  mustChangePinUser?: { tenant: Tenant; user: StaffUser } | null;
  onAuthenticated: () => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  t,
  currentLanguage,
  onLanguageChange,
  mustChangePinUser,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Login Form
  const [workspaceIdentifier, setWorkspaceIdentifier] = useState(() => getLastWorkspaceHint());
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');

  // Signup Form (Admin Create Organization)
  const [businessName, setBusinessName] = useState('');
  const [address, setAddress] = useState('');
  const [phoneWhatsapp, setPhoneWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('Harare');
  const [adminDisplayName, setAdminDisplayName] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [signupPin, setSignupPin] = useState('');
  const [signupConfirmPin, setSignupConfirmPin] = useState('');

  // Mandatory First-Login PIN Change Form
  const [currentTempPin, setCurrentTempPin] = useState('');
  const [newSecretPin, setNewSecretPin] = useState('');
  const [confirmSecretPin, setConfirmSecretPin] = useState('');

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!workspaceIdentifier.trim() || !username.trim()) {
      setErrorMsg('Please enter your Business Code/Name and Username.');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setErrorMsg('PIN must be exactly 4 digits.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await apiLogin({
        workspaceIdentifier: workspaceIdentifier.trim(),
        username: username.trim(),
        pin,
      });
      await setActiveSession(res.tenant, res.user, pin);
      if (!res.user.mustChangePin) {
        void syncWithServer();
      }
      onAuthenticated();
    } catch (err) {
      // If network/offline/gateway failure, try offline credential cache
      if (!navigator.onLine || isNetworkOrGatewayError(err)) {
        const offlineMatch = await verifyOfflineLogin(workspaceIdentifier, username, pin);
        if (offlineMatch) {
          await setActiveSession(offlineMatch.tenant, offlineMatch.user);
          onAuthenticated();
          setIsLoading(false);
          return;
        }
      }
      setErrorMsg(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!businessName.trim() || !address.trim() || !phoneWhatsapp.trim()) {
      setErrorMsg('Business Name, Address, and Phone (WhatsApp) are required.');
      return;
    }
    if (adminUsername.trim().length < 2) {
      setErrorMsg('Admin username must be at least 2 characters.');
      return;
    }
    if (!/^\d{4}$/.test(signupPin)) {
      setErrorMsg('Secret PIN must be exactly 4 numeric digits.');
      return;
    }
    if (signupPin !== signupConfirmPin) {
      setErrorMsg('PINs do not match.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await apiSignupTenant({
        businessName: businessName.trim(),
        address: address.trim(),
        phoneWhatsapp: phoneWhatsapp.trim(),
        email: email.trim(),
        city: city.trim() || 'Harare',
        adminUsername: adminUsername.trim(),
        adminDisplayName: adminDisplayName.trim() || adminUsername.trim(),
        pin: signupPin,
      });
      await setActiveSession(res.tenant, res.user, signupPin);
      void syncWithServer();
      onAuthenticated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Workspace creation failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleMandatoryPinChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!mustChangePinUser) return;

    if (!/^\d{4}$/.test(currentTempPin) || !/^\d{4}$/.test(newSecretPin)) {
      setErrorMsg('Both current and new PINs must be 4 numeric digits.');
      return;
    }
    if (newSecretPin !== confirmSecretPin) {
      setErrorMsg('New secret PINs do not match.');
      return;
    }
    if (newSecretPin === currentTempPin) {
      setErrorMsg('Choose a new secret PIN different from the temporary PIN.');
      return;
    }

    setIsLoading(true);
    try {
      const { user } = await apiChangePin({
        currentPin: currentTempPin,
        newPin: newSecretPin,
      });
      await setActiveSession(mustChangePinUser.tenant, user, newSecretPin);
      void syncWithServer();
      onAuthenticated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update PIN');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignOutPending = () => {
    void apiLogout();
    clearActiveSession();
  };

  // MANDATORY PIN CHANGE SCREEN FOR STAFF FIRST LOGIN
  if (mustChangePinUser) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <KeyRound className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900">{t.changeSecretPinTitle}</h2>
              <p className="text-xs text-slate-500">
                {mustChangePinUser.tenant.businessName} • @{mustChangePinUser.user.username}
              </p>
            </div>
          </div>

          <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-950 font-medium">
            {t.changeSecretPinSubtitle}
          </div>

          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs font-bold text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleMandatoryPinChange} className="space-y-3.5">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Temporary Admin-Assigned PIN (4 digits)
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={currentTempPin}
                onChange={(e) => setCurrentTempPin(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                className="w-full px-4 py-3 border border-slate-300 rounded-2xl text-center text-2xl font-mono tracking-[0.5em] text-slate-900"
                autoFocus
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Your New Secret 4-Digit PIN
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={newSecretPin}
                onChange={(e) => setNewSecretPin(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                className="w-full px-4 py-3 border border-indigo-300 rounded-2xl text-center text-2xl font-mono tracking-[0.5em] text-slate-900 focus:ring-2 focus:ring-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Confirm New Secret PIN
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={confirmSecretPin}
                onChange={(e) => setConfirmSecretPin(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                className="w-full px-4 py-3 border border-indigo-300 rounded-2xl text-center text-2xl font-mono tracking-[0.5em] text-slate-900 focus:ring-2 focus:ring-indigo-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-600 text-white font-black text-sm uppercase tracking-wider rounded-2xl border-b-4 border-emerald-700 shadow-lg flex items-center justify-center gap-2 transition-all disabled:opacity-60"
            >
              <CheckCircle2 className="w-5 h-5" />
              <span>{isLoading ? 'Updating...' : 'Save Secret PIN & Enter'}</span>
            </button>
          </form>

          <button
            type="button"
            onClick={handleSignOutPending}
            className="w-full py-2 text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Switch Account</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center p-3 sm:p-5 select-none">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden border border-slate-200">
        {/* Top Brand Header */}
        <div className="bg-indigo-600 text-white p-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img
              src="/icon-192.png"
              alt="Comfort Pocket Ledger"
              className="w-12 h-12 rounded-2xl shadow-md border-2 border-indigo-300/50 bg-indigo-800 object-cover"
            />
            <div>
              <h1 className="text-lg font-black tracking-tight leading-tight uppercase">
                {t.appName}
              </h1>
              <p className="text-xs text-indigo-100 font-medium">{t.tagline}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const next: SupportedLanguage =
                currentLanguage === 'en' ? 'sn' : currentLanguage === 'sn' ? 'nd' : 'en';
              onLanguageChange(next);
            }}
            className="px-2.5 py-1 bg-indigo-700 hover:bg-indigo-800 text-indigo-100 rounded-xl text-xs font-black uppercase border border-indigo-400/50"
          >
            {currentLanguage}
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="p-4 pb-0">
          <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-2xl border border-slate-200">
            <button
              type="button"
              id="auth-tab-login"
              onClick={() => {
                setMode('login');
                setErrorMsg('');
              }}
              className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                mode === 'login'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.signInTitle}
            </button>
            <button
              type="button"
              id="auth-tab-signup"
              onClick={() => {
                setMode('signup');
                setErrorMsg('');
              }}
              className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                mode === 'signup'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create Business
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {!navigator.onLine && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 font-semibold flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Offline mode: previously signed-in staff can unlock their local workspace.</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs font-bold text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handleLoginSubmit} className="space-y-3.5" id="staff-login-form">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  {t.workspaceCodeOrName} *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    id="login-workspace-input"
                    value={workspaceIdentifier}
                    onChange={(e) => setWorkspaceIdentifier(e.target.value)}
                    placeholder="e.g. AB-1234 or Tendai Hardware"
                    className="w-full pl-9 pr-3.5 py-3 border border-slate-300 rounded-2xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    required
                  />
                  <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  {t.username} *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    id="login-username-input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. tendai or rep1"
                    className="w-full pl-9 pr-3.5 py-3 border border-slate-300 rounded-2xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    required
                  />
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  {t.pinLabel} *
                </label>
                <div className="relative">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    id="login-pin-input"
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="••••"
                    className="w-full pl-9 pr-3.5 py-3 border border-slate-300 rounded-2xl text-center text-xl font-mono tracking-[0.5em] text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    required
                  />
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                </div>
              </div>

              <button
                type="submit"
                id="login-submit-btn"
                disabled={isLoading}
                className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-black text-sm uppercase tracking-wider rounded-2xl border-b-4 border-indigo-800 shadow-lg flex items-center justify-center gap-2 transition-all disabled:opacity-60"
              >
                <LogIn className="w-5 h-5" />
                <span>{isLoading ? 'Signing In...' : t.signInButton}</span>
              </button>

              <p className="text-[11px] text-slate-500 text-center pt-1">
                Staff members receive their Workspace Code, Username, and temporary 4-digit PIN from their Admin.
              </p>
            </form>
          ) : (
            <form onSubmit={handleSignupSubmit} className="space-y-3" id="admin-signup-form">
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-[11px] text-emerald-900 font-semibold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Creates an isolated multi-tenant business workspace with you as Admin.</span>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  {t.businessName} *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    id="signup-business-name"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="e.g. Mbare Fresh Supplies"
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
                    required
                  />
                  <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    {t.businessAddress} *
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      id="signup-address"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Stand 14, Mbare"
                      className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
                      required
                    />
                    <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Phone / WhatsApp *
                  </label>
                  <div className="relative">
                    <input
                      type="tel"
                      id="signup-phone"
                      value={phoneWhatsapp}
                      onChange={(e) => setPhoneWhatsapp(e.target.value)}
                      placeholder="+263 77 123 4567"
                      className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
                      required
                    />
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Business Email (Optional — for Letterhead & PDFs)
                </label>
                <div className="relative">
                  <input
                    type="email"
                    id="signup-email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="accounts@yourbusiness.com"
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
                  />
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Admin Full Name *
                  </label>
                  <input
                    type="text"
                    id="signup-admin-name"
                    value={adminDisplayName}
                    onChange={(e) => setAdminDisplayName(e.target.value)}
                    placeholder="e.g. Tendai Moyo"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
                    required
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Admin Username *
                  </label>
                  <input
                    type="text"
                    id="signup-admin-username"
                    value={adminUsername}
                    onChange={(e) => setAdminUsername(e.target.value)}
                    placeholder="e.g. tendai"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">City</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Harare"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    4-Digit PIN *
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    id="signup-pin"
                    value={signupPin}
                    onChange={(e) => setSignupPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="••••"
                    className="w-full px-2 py-2.5 border border-slate-300 rounded-xl text-center font-mono text-base tracking-widest text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">Confirm *</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    id="signup-confirm-pin"
                    value={signupConfirmPin}
                    onChange={(e) => setSignupConfirmPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="••••"
                    className="w-full px-2 py-2.5 border border-slate-300 rounded-xl text-center font-mono text-base tracking-widest text-slate-900"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                id="signup-submit-btn"
                disabled={isLoading}
                className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white font-black text-sm uppercase tracking-wider rounded-2xl border-b-4 border-emerald-700 shadow-lg flex items-center justify-center gap-2 transition-all disabled:opacity-60"
              >
                <ShieldCheck className="w-5 h-5" />
                <span>{isLoading ? 'Creating Workspace...' : t.createBusinessButton}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

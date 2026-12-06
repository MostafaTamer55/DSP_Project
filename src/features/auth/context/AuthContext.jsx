import React, { createContext, useContext, useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../../lib/supabase';
import { setProgressUserId, syncProgressFromRemote } from '../../progress/services/progressService';

const AuthContext = createContext(null);

const readLocal = (key, fallback) => {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
};

const toCurrentUser = (user) => {
  if (!user) return null;
  return {
    cohort: readLocal('dsp_user_cohort', 'ECE 28'),
    academicYear: readLocal('dsp_user_academic_year', 'الفرقة الثالثة'),
    id: user.id,
    name:
      user.user_metadata?.full_name ||
      user.user_metadata?.name ||
      user.email?.split('@')[0] ||
      'Student',
    email: user.email || '',
    role: user.user_metadata?.role || 'student',
  };
};

const configurationError = 'Connect this app to Supabase before using accounts.';

export const AuthProvider = ({ children }) => {
  const [currentUser, setCurrentUser] = useState(null);
  const [isLoading, setIsLoading] = useState(isSupabaseConfigured);

  // Scope progress to the signed-in user (set during render so children read the
  // right user's data on first paint), then pull their saved progress from Supabase.
  setProgressUserId(currentUser?.id);
  useEffect(() => {
    if (currentUser?.id) syncProgressFromRemote();
  }, [currentUser?.id]);

  useEffect(() => {
    try {
      localStorage.removeItem('dsp_password_overrides');
      localStorage.removeItem('dsp_registered_accounts');
      localStorage.removeItem('dsp_auth_session');
    } catch {
      // Browser storage is optional.
    }
    if (!isSupabaseConfigured) {
      return undefined;
    }

    let active = true;
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      setCurrentUser(error ? null : toCurrentUser(data.session?.user));
      setIsLoading(false);
    });

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setCurrentUser(toCurrentUser(session?.user));
      setIsLoading(false);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const parseLockStatus = (data) => ({
    locked: Boolean(data?.locked),
    permanent: Boolean(data?.permanent),
    secondsRemaining: Number(data?.seconds_remaining) || 0,
    failedCount: Number(data?.failed_count) || 0,
  });

  // Server-side lockout state, keyed by email (shared across browsers/devices).
  // If the RPCs are not installed yet (schema.sql not run) we fail open.
  const getLoginLockStatus = async (email) => {
    if (!supabase) return null;
    const { data, error } = await supabase.rpc('login_lock_status', { p_email: email });
    return error ? null : parseLockStatus(data);
  };

  const login = async (email, password) => {
    if (!supabase) return { success: false, error: configurationError };
    const cleanEmail = email.trim();

    const before = await getLoginLockStatus(cleanEmail);
    if (before?.locked) return { success: false, reason: 'LOCKED', lock: before };

    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (error) {
      const badCredentials =
        error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message || '');
      if (badCredentials) {
        const { data: lockData, error: rpcError } = await supabase.rpc('record_login_failure', {
          p_email: cleanEmail,
        });
        const lock = rpcError ? null : parseLockStatus(lockData);
        if (lock?.locked) return { success: false, reason: 'LOCKED', lock };
        return { success: false, reason: 'INCORRECT_PASSWORD', lock, error: error.message };
      }
      return { success: false, reason: 'AUTH_FAILED', error: error.message };
    }
    // Signed in: reset the failure counter (uses the new session's JWT).
    await supabase.rpc('clear_login_attempts');
    const user = toCurrentUser(data.user);
    setCurrentUser(user);
    return { success: true, user };
  };

  const signup = async ({ name, email, password }) => {
    if (!supabase) return { success: false, error: configurationError };
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: {
        data: { full_name: name.trim(), role: 'student' },
        emailRedirectTo: window.location.origin,
      },
    });
    if (error) return { success: false, error: error.message };
    if (data.session) setCurrentUser(toCurrentUser(data.user));
    return { success: true, requiresEmailConfirmation: !data.session };
  };

  const updatePassword = async (_email, newPassword) => {
    if (!supabase) throw new Error(configurationError);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
    // A completed password reset also lifts any login lockout.
    await supabase.rpc('clear_login_attempts');
    return true;
  };

  // Cohort / academic year are per-device display preferences.
  const updateCohort = (newCohort, newYear) => {
    const cleanCohort = String(newCohort || '').trim();
    const cleanYear = newYear ? String(newYear).trim() : '';
    try {
      if (cleanCohort) localStorage.setItem('dsp_user_cohort', cleanCohort);
      if (cleanYear) localStorage.setItem('dsp_user_academic_year', cleanYear);
    } catch {
      // Browser storage is optional.
    }
    setCurrentUser((prev) =>
      prev
        ? {
            ...prev,
            ...(cleanCohort && { cohort: cleanCohort }),
            ...(cleanYear && { academicYear: cleanYear }),
          }
        : prev,
    );
  };

  const logout = async () => {
    if (!supabase) {
      setCurrentUser(null);
      return;
    }
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setCurrentUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        isAuthenticated: Boolean(currentUser),
        isLoading,
        isSupabaseConfigured,
        login,
        getLoginLockStatus,
        signup,
        updatePassword,
        updateCohort,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthContext;
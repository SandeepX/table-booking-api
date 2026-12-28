import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  api,
  clearSession,
  getSession,
  saveAuthResponse,
  subscribeSession,
  updateSessionUser,
  type StoredSession,
} from '../api/client';
import type { AuthResponse, Role, User } from '../api/types';

interface RegisterInput {
  name: string;
  email: string;
  password: string;
  phone?: string;
}

interface AuthContextValue {
  session: StoredSession | null;
  user: User | null;
  role: Role | null;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (input: RegisterInput) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<User | null>;
  updateUserLocal: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<StoredSession | null>(() => getSession());

  useEffect(() => {
    const unsubscribe = subscribeSession(setSession);
    return unsubscribe;
  }, []);

  const refreshUser = useCallback(async (): Promise<User | null> => {
    if (!getSession()) return null;
    try {
      const user = await api.get<User>('/auth/me');
      updateSessionUser(user);
      return user;
    } catch {
      return null;
    }
  }, []);

  // Validate the stored access token on first load (auto-refreshes if needed).
  useEffect(() => {
    if (getSession()) {
      void refreshUser();
    }
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    const response = await api.post<AuthResponse>(
      '/auth/login',
      { email, password },
      { skipAuthRefresh: true },
    );
    saveAuthResponse(response);
    return response.user;
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    const response = await api.post<AuthResponse>(
      '/auth/register',
      input,
      { skipAuthRefresh: true },
    );
    saveAuthResponse(response);
    return response.user;
  }, []);

  const logout = useCallback(async () => {
    const refreshToken = getSession()?.refreshToken;
    clearSession();
    if (refreshToken) {
      try {
        await api.post('/auth/logout', { refreshToken }, { skipAuthRefresh: true });
      } catch {
        // The local session is already cleared; server revocation is best-effort.
      }
    }
  }, []);

  const updateUserLocal = useCallback((user: User) => {
    updateSessionUser(user);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      role: session?.user.role ?? null,
      isAuthenticated: Boolean(session),
      login,
      register,
      logout,
      refreshUser,
      updateUserLocal,
    }),
    [session, login, register, logout, refreshUser, updateUserLocal],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return context;
}

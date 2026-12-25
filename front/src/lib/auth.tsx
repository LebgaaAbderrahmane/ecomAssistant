import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { api, type ApiError } from "./api.js";
import { queryClient } from "./queryClient.js";
import i18n from "../i18n/index.js";

function normalizeLanguage(language?: string | null): "fr" | "en" | "ar" | null {
  const base = (language ?? "").split("-")[0];
  return base === "fr" || base === "en" || base === "ar" ? base : null;
}

interface User {
  id: string;
  email: string;
  name: string;
  shopName?: string;
  preferredLanguage?: string;
}

interface LoginResponse {
  message: string;
  merchant: {
    id: string;
    email: string;
    shopName?: string;
    preferredLanguage?: string;
  };
}

interface VerifyEmailResponse {
  message: string;
  merchant: User & { isVerified: boolean };
}

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isCheckingAuth: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (shopName: string, email: string, password: string) => Promise<void>;
  verifyEmail: (email: string, code: string) => Promise<void>;
  updateShopName: (shopName: string) => Promise<void>;
  logout: () => void;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | null>(null);

function createDevSession(email: string, name?: string) {
  const user: User = { id: "dev-1", email, name: name || email.split("@")[0] };
  return { user };
}

function persistUser(user: User) {
  localStorage.setItem("user", JSON.stringify(user));
}

function isApiError(err: unknown): err is ApiError {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    "message" in err
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => {
    const stored = localStorage.getItem("user");
    return stored ? JSON.parse(stored) : null;
  });
  const [isAuthenticated, setIsAuthenticated] = useState(
    () => !!localStorage.getItem("user"),
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const userRef = useRef(user);
  userRef.current = user;

  useEffect(() => {
    if (!isAuthenticated) return;
    const preferred = normalizeLanguage(user?.preferredLanguage);
    if (preferred && normalizeLanguage(i18n.language) !== preferred) {
      void i18n.changeLanguage(preferred);
    }
  }, [isAuthenticated, user?.preferredLanguage]);

  useEffect(() => {
    const handleLanguageChanged = (language: string) => {
      const next = normalizeLanguage(language);
      if (!next) return;
      localStorage.setItem("language", next);
      const currentUser = userRef.current;
      if (!isAuthenticated || !currentUser || currentUser.preferredLanguage === next) return;
      const updated: User = { ...currentUser, preferredLanguage: next };
      persistUser(updated);
      setUser(updated);
      api.patch("/auth/me/preferences", { preferredLanguage: next }).catch(() => {});
    };
    i18n.on("languageChanged", handleLanguageChanged);
    return () => {
      i18n.off("languageChanged", handleLanguageChanged);
    };
  }, [isAuthenticated]);

  const devLogin = useCallback((email: string, name?: string) => {
    const { user } = createDevSession(email, name);
    persistUser(user);
    setUser(user);
    setIsAuthenticated(true);
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      setIsLoading(true);
      try {
        if (import.meta.env.VITE_DEV_AUTH === "true") {
          devLogin(email);
          return;
        }
        const data = await api.post<LoginResponse>("/auth/login", {
          email,
          password,
        });
        const user: User = {
          id: data.merchant.id,
          email: data.merchant.email,
          name: data.merchant.shopName || email.split("@")[0],
          shopName: data.merchant.shopName,
          preferredLanguage: data.merchant.preferredLanguage,
        };
        persistUser(user);
        setUser(user);
        setIsAuthenticated(true);
      } finally {
        setIsLoading(false);
      }
    },
    [devLogin],
  );

  const signup = useCallback(
    async (shopName: string, email: string, password: string) => {
      setIsLoading(true);
      try {
        if (import.meta.env.VITE_DEV_AUTH === "true") {
          devLogin(email, shopName);
          return;
        }
        await api.post("/auth/signup", { shopName, email, password });
      } finally {
        setIsLoading(false);
      }
    },
    [devLogin],
  );

  const verifyEmail = useCallback(async (email: string, code: string) => {
    setIsLoading(true);
    try {
      const data = await api.post<VerifyEmailResponse>("/auth/verify-email", {
        email,
        code,
      });
      const user: User = {
        id: data.merchant.id,
        email: data.merchant.email,
        name: data.merchant.shopName || data.merchant.name,
        shopName: data.merchant.shopName,
        preferredLanguage: data.merchant.preferredLanguage,
      };
      persistUser(user);
      setUser(user);
      setIsAuthenticated(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const updateShopName = useCallback(async (shopName: string) => {
    const { id, email, name, shopName: saved, preferredLanguage } = await api.patch<User>("/auth/me", { shopName });
    const updated: User = { id, email, name, shopName: saved, preferredLanguage };
    persistUser(updated);
    setUser(updated);
  }, []);

  // The next merchant on this browser must not see the data of this one.
  const endSession = useCallback(() => {
    localStorage.removeItem("user");
    queryClient.clear();
    setUser(null);
    setIsAuthenticated(false);
  }, []);

  const logout = useCallback(() => {
    api.post("/auth/logout", {}).catch(() => {});
    endSession();
  }, [endSession]);

  useEffect(() => {
    window.addEventListener("auth:expired", endSession);
    return () => window.removeEventListener("auth:expired", endSession);
  }, [endSession]);

  useEffect(() => {
    if (import.meta.env.VITE_DEV_AUTH === "true") {
      setIsCheckingAuth(false);
      return;
    }

    let cancelled = false;
    api
      .get<{ id: string; email: string; name: string; shopName?: string; preferredLanguage?: string }>(
        "/auth/me",
      )
      .then((data) => {
        if (cancelled) return;
        const fresh: User = {
          id: data.id,
          email: data.email,
          name: data.name,
          shopName: data.shopName,
          preferredLanguage: data.preferredLanguage,
        };
        persistUser(fresh);
        setUser(fresh);
        setIsAuthenticated(true);
      })
      .catch((err) => {
        if (cancelled) return;
        if (isApiError(err) && err.status === 401) endSession();
      })
      .finally(() => {
        if (cancelled) return;
        setIsCheckingAuth(false);
      });
    return () => {
      cancelled = true;
    };
  }, [endSession]);

  return (
      <AuthContext.Provider
        value={{
          user,
          isAuthenticated,
          isCheckingAuth,
          login,
        signup,
        verifyEmail,
        updateShopName,
        logout,
        isLoading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import "./i18n/index.js";
import { AuthProvider } from "./lib/auth.js";
import { NotificationProvider } from "./lib/notifications.js";
import { ThemeProvider } from "./lib/theme.js";
import { queryClient } from "./lib/queryClient.js";
import { TooltipProvider } from "./components/primitives/index.js";
import { ErrorBoundary } from "./components/ErrorBoundary.js";
import { RouteFallback } from "./components/layout/RouteFallback.js";
import { DisconnectModal } from "./components/ui/DisconnectModal.js";
import { ProtectedRoute } from "./components/auth/ProtectedRoute.js";
import { AppLayout } from "./components/layout/AppLayout.js";

const Login = lazy(() => import("./pages/auth/Login.js").then((m) => ({ default: m.Login })));
const Signup = lazy(() => import("./pages/auth/Signup.js").then((m) => ({ default: m.Signup })));
const ForgotPassword = lazy(() =>
  import("./pages/auth/ForgotPassword.js").then((m) => ({ default: m.ForgotPassword })),
);
const ResetPassword = lazy(() =>
  import("./pages/auth/ResetPassword.js").then((m) => ({ default: m.ResetPassword })),
);
const OnboardingLayout = lazy(() =>
  import("./pages/onboarding/OnboardingLayout.js").then((m) => ({ default: m.OnboardingLayout })),
);
const StoreConnection = lazy(() =>
  import("./pages/onboarding/StoreConnection.js").then((m) => ({ default: m.StoreConnection })),
);
const WhatsAppSetup = lazy(() =>
  import("./pages/onboarding/WhatsAppSetup.js").then((m) => ({ default: m.WhatsAppSetup })),
);
const AgentConfig = lazy(() =>
  import("./pages/onboarding/AgentConfig.js").then((m) => ({ default: m.AgentConfig })),
);
const Activation = lazy(() =>
  import("./pages/onboarding/Activation.js").then((m) => ({ default: m.Activation })),
);
const DashboardHome = lazy(() =>
  import("./pages/dashboard/DashboardHome.js").then((m) => ({ default: m.DashboardHome })),
);
const Catalog = lazy(() =>
  import("./pages/dashboard/Catalog.js").then((m) => ({ default: m.Catalog })),
);
const Orders = lazy(() => import("./pages/dashboard/Orders.js").then((m) => ({ default: m.Orders })));
const Escalations = lazy(() =>
  import("./pages/dashboard/Escalations.js").then((m) => ({ default: m.Escalations })),
);
const Settings = lazy(() =>
  import("./pages/dashboard/Settings.js").then((m) => ({ default: m.Settings })),
);
const Notifications = lazy(() =>
  import("./pages/dashboard/Notifications.js").then((m) => ({ default: m.Notifications })),
);
const Profile = lazy(() =>
  import("./pages/dashboard/Profile.js").then((m) => ({ default: m.Profile })),
);
const Customers = lazy(() =>
  import("./pages/dashboard/Customers.js").then((m) => ({ default: m.Customers })),
);
const Design = lazy(() =>
  import("./pages/design/Design.js").then((m) => ({ default: m.Design })),
);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ThemeProvider>
          <AuthProvider>
            <NotificationProvider>
              <BrowserRouter>
                <ErrorBoundary>
                  <Suspense fallback={<RouteFallback />}>
                    <Routes>
                      <Route path="/login" element={<Login />} />
                      <Route path="/signup" element={<Signup />} />
                      <Route path="/forgot-password" element={<ForgotPassword />} />
                      <Route path="/reset-password" element={<ResetPassword />} />
                      <Route path="/design" element={<Design />} />
                      <Route element={<ProtectedRoute />}>
                        <Route path="/onboarding" element={<OnboardingLayout />}>
                          <Route index element={<Navigate to="store" replace />} />
                          <Route path="store" element={<StoreConnection />} />
                          <Route path="whatsapp" element={<WhatsAppSetup />} />
                          <Route path="agent" element={<AgentConfig />} />
                          <Route path="activate" element={<Activation />} />
                        </Route>
                        <Route path="/dashboard" element={<AppLayout />}>
                          <Route index element={<DashboardHome />} />
                          <Route path="orders" element={<Orders />} />
                          <Route path="customers" element={<Customers />} />
                          <Route path="catalog" element={<Catalog />} />
                          <Route path="escalations" element={<Escalations />} />
                          <Route path="settings" element={<Settings />} />
                          <Route path="profile" element={<Profile />} />
                          <Route path="billing" element={<Navigate to="/dashboard" replace />} />
                          <Route path="notifications" element={<Notifications />} />
                        </Route>
                      </Route>
                      <Route path="*" element={<Navigate to="/login" replace />} />
                    </Routes>
                  </Suspense>
                </ErrorBoundary>
                <DisconnectModal />
                <Toaster position="bottom-center" richColors />
              </BrowserRouter>
            </NotificationProvider>
          </AuthProvider>
        </ThemeProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

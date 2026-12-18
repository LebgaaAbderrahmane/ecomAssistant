import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { DirectionProvider } from "@radix-ui/react-direction";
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
const OnboardingResume = lazy(() =>
  import("./pages/onboarding/OnboardingLayout.js").then((m) => ({ default: m.OnboardingResume })),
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
const Inbox = lazy(() => import("./pages/dashboard/inbox/Inbox.js").then((m) => ({ default: m.Inbox })));
const Escalations = lazy(() =>
  import("./pages/dashboard/Escalations.js").then((m) => ({ default: m.Escalations })),
);
const SettingsLayout = lazy(() =>
  import("./pages/dashboard/settings/SettingsLayout.js").then((m) => ({ default: m.SettingsLayout })),
);
const SettingsIndexRedirect = lazy(() =>
  import("./pages/dashboard/settings/SettingsLayout.js").then((m) => ({ default: m.SettingsIndexRedirect })),
);
const AgentSettings = lazy(() =>
  import("./pages/dashboard/settings/AgentSettings.js").then((m) => ({ default: m.AgentSettings })),
);
const StoreSettings = lazy(() =>
  import("./pages/dashboard/settings/StoreSettings.js").then((m) => ({ default: m.StoreSettings })),
);
const WhatsAppSettings = lazy(() =>
  import("./pages/dashboard/settings/WhatsAppSettings.js").then((m) => ({ default: m.WhatsAppSettings })),
);
const WilayaSettings = lazy(() =>
  import("./pages/dashboard/settings/WilayaSettings.js").then((m) => ({ default: m.WilayaSettings })),
);
const DeliverySettings = lazy(() =>
  import("./pages/dashboard/settings/DeliverySettings.js").then((m) => ({ default: m.DeliverySettings })),
);
const AccountSettings = lazy(() =>
  import("./pages/dashboard/settings/AccountSettings.js").then((m) => ({ default: m.AccountSettings })),
);
const Notifications = lazy(() =>
  import("./pages/dashboard/Notifications.js").then((m) => ({ default: m.Notifications })),
);
const Customers = lazy(() =>
  import("./pages/dashboard/Customers.js").then((m) => ({ default: m.Customers })),
);
const Billing = lazy(() =>
  import("./pages/dashboard/Billing.js").then((m) => ({ default: m.Billing })),
);
const Design = lazy(() =>
  import("./pages/design/Design.js").then((m) => ({ default: m.Design })),
);

export function App() {
  const { i18n } = useTranslation();
  const dir = i18n.dir() === "rtl" ? "rtl" : "ltr";
  return (
    <DirectionProvider dir={dir}>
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
                          <Route index element={<OnboardingResume />} />
                          <Route path="store" element={<StoreConnection />} />
                          <Route path="whatsapp" element={<WhatsAppSetup />} />
                          <Route path="agent" element={<AgentConfig />} />
                          <Route path="activate" element={<Activation />} />
                        </Route>
                        <Route path="/dashboard" element={<AppLayout />}>
                          <Route index element={<DashboardHome />} />
                          <Route path="inbox" element={<Inbox />} />
                          <Route path="orders" element={<Orders />} />
                          <Route path="customers" element={<Customers />} />
                          <Route path="catalog" element={<Catalog />} />
                          <Route path="escalations" element={<Escalations />} />
                          <Route path="settings" element={<SettingsLayout />}>
                            <Route index element={<SettingsIndexRedirect />} />
                            <Route path="agent" element={<AgentSettings />} />
                            <Route path="store" element={<StoreSettings />} />
                            <Route path="whatsapp" element={<WhatsAppSettings />} />
                            <Route path="wilaya" element={<WilayaSettings />} />
                            <Route path="delivery" element={<DeliverySettings />} />
                            <Route path="account" element={<AccountSettings />} />
                            <Route path="billing" element={<Navigate to="/dashboard/billing" replace />} />
                          </Route>
                          <Route path="profile" element={<Navigate to="/dashboard/settings/account" replace />} />
                          <Route path="billing" element={<Billing />} />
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
    </DirectionProvider>
  );
}

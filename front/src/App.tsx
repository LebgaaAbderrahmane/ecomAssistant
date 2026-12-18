import { lazy, Suspense, type ReactNode } from "react";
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
import { DisconnectModal } from "./components/ui/DisconnectModal.js";
import { ProtectedRoute } from "./components/auth/ProtectedRoute.js";
import { AppLayout } from "./components/layout/AppLayout.js";
import {
  AuthPageSkeleton,
  BillingPageSkeleton,
  CatalogPageSkeleton,
  CustomersPageSkeleton,
  DashboardHomeSkeleton,
  DesignPageSkeleton,
  EscalationsPageSkeleton,
  InboxPageSkeleton,
  NotificationsPageSkeleton,
  OrdersPageSkeleton,
} from "./components/layout/PageSkeletons.js";
import { OnboardingLayout, OnboardingResume } from "./pages/onboarding/OnboardingLayout.js";
import {
  ActivationSkeleton,
  AgentConfigSkeleton,
  StoreConnectionSkeleton,
  WhatsAppSetupSkeleton,
} from "./pages/onboarding/OnboardingSkeletons.js";
import { SettingsIndexRedirect, SettingsLayout } from "./pages/dashboard/settings/SettingsLayout.js";
import {
  AccountSettingsSkeleton,
  AgentSettingsSkeleton,
  DeliverySettingsSkeleton,
  StoreSettingsSkeleton,
  WhatsAppSettingsSkeleton,
  WilayaSettingsSkeleton,
} from "./pages/dashboard/settings/SettingsSkeletons.js";

const Login = lazy(() => import("./pages/auth/Login.js").then((m) => ({ default: m.Login })));
const Signup = lazy(() => import("./pages/auth/Signup.js").then((m) => ({ default: m.Signup })));
const ForgotPassword = lazy(() =>
  import("./pages/auth/ForgotPassword.js").then((m) => ({ default: m.ForgotPassword })),
);
const ResetPassword = lazy(() =>
  import("./pages/auth/ResetPassword.js").then((m) => ({ default: m.ResetPassword })),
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
const Inbox = lazy(() => import("./pages/dashboard/inbox/Inbox.js").then((m) => ({ default: m.Inbox })));
const Escalations = lazy(() =>
  import("./pages/dashboard/Escalations.js").then((m) => ({ default: m.Escalations })),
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

function Suspended({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  return <Suspense fallback={fallback}>{children}</Suspense>;
}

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
                  <Routes>
                    <Route
                      path="/login"
                      element={
                        <Suspended fallback={<AuthPageSkeleton />}>
                          <Login />
                        </Suspended>
                      }
                    />
                    <Route
                      path="/signup"
                      element={
                        <Suspended fallback={<AuthPageSkeleton />}>
                          <Signup />
                        </Suspended>
                      }
                    />
                    <Route
                      path="/forgot-password"
                      element={
                        <Suspended fallback={<AuthPageSkeleton />}>
                          <ForgotPassword />
                        </Suspended>
                      }
                    />
                    <Route
                      path="/reset-password"
                      element={
                        <Suspended fallback={<AuthPageSkeleton />}>
                          <ResetPassword />
                        </Suspended>
                      }
                    />
                    <Route
                      path="/design"
                      element={
                        <Suspended fallback={<DesignPageSkeleton />}>
                          <Design />
                        </Suspended>
                      }
                    />
                    <Route element={<ProtectedRoute />}>
                      <Route path="/onboarding" element={<OnboardingLayout />}>
                        <Route index element={<OnboardingResume />} />
                        <Route
                          path="store"
                          element={
                            <Suspended fallback={<StoreConnectionSkeleton />}>
                              <StoreConnection />
                            </Suspended>
                          }
                        />
                        <Route
                          path="whatsapp"
                          element={
                            <Suspended fallback={<WhatsAppSetupSkeleton />}>
                              <WhatsAppSetup />
                            </Suspended>
                          }
                        />
                        <Route
                          path="agent"
                          element={
                            <Suspended fallback={<AgentConfigSkeleton />}>
                              <AgentConfig />
                            </Suspended>
                          }
                        />
                        <Route
                          path="activate"
                          element={
                            <Suspended fallback={<ActivationSkeleton />}>
                              <Activation />
                            </Suspended>
                          }
                        />
                      </Route>
                      <Route path="/dashboard" element={<AppLayout />}>
                        <Route
                          index
                          element={
                            <Suspended fallback={<DashboardHomeSkeleton />}>
                              <DashboardHome />
                            </Suspended>
                          }
                        />
                        <Route
                          path="inbox"
                          element={
                            <Suspended fallback={<InboxPageSkeleton />}>
                              <Inbox />
                            </Suspended>
                          }
                        />
                        <Route
                          path="orders"
                          element={
                            <Suspended fallback={<OrdersPageSkeleton />}>
                              <Orders />
                            </Suspended>
                          }
                        />
                        <Route
                          path="customers"
                          element={
                            <Suspended fallback={<CustomersPageSkeleton />}>
                              <Customers />
                            </Suspended>
                          }
                        />
                        <Route
                          path="catalog"
                          element={
                            <Suspended fallback={<CatalogPageSkeleton />}>
                              <Catalog />
                            </Suspended>
                          }
                        />
                        <Route
                          path="escalations"
                          element={
                            <Suspended fallback={<EscalationsPageSkeleton />}>
                              <Escalations />
                            </Suspended>
                          }
                        />
                        <Route path="settings" element={<SettingsLayout />}>
                          <Route index element={<SettingsIndexRedirect />} />
                          <Route
                            path="agent"
                            element={
                              <Suspended fallback={<AgentSettingsSkeleton />}>
                                <AgentSettings />
                              </Suspended>
                            }
                          />
                          <Route
                            path="store"
                            element={
                              <Suspended fallback={<StoreSettingsSkeleton />}>
                                <StoreSettings />
                              </Suspended>
                            }
                          />
                          <Route
                            path="whatsapp"
                            element={
                              <Suspended fallback={<WhatsAppSettingsSkeleton />}>
                                <WhatsAppSettings />
                              </Suspended>
                            }
                          />
                          <Route
                            path="wilaya"
                            element={
                              <Suspended fallback={<WilayaSettingsSkeleton />}>
                                <WilayaSettings />
                              </Suspended>
                            }
                          />
                          <Route
                            path="delivery"
                            element={
                              <Suspended fallback={<DeliverySettingsSkeleton />}>
                                <DeliverySettings />
                              </Suspended>
                            }
                          />
                          <Route
                            path="account"
                            element={
                              <Suspended fallback={<AccountSettingsSkeleton />}>
                                <AccountSettings />
                              </Suspended>
                            }
                          />
                          <Route
                            path="billing"
                            element={<Navigate to="/dashboard/billing" replace />}
                          />
                        </Route>
                        <Route
                          path="profile"
                          element={<Navigate to="/dashboard/settings/account" replace />}
                        />
                        <Route
                          path="billing"
                          element={
                            <Suspended fallback={<BillingPageSkeleton />}>
                              <Billing />
                            </Suspended>
                          }
                        />
                        <Route
                          path="notifications"
                          element={
                            <Suspended fallback={<NotificationsPageSkeleton />}>
                              <Notifications />
                            </Suspended>
                          }
                        />
                      </Route>
                    </Route>
                    <Route path="*" element={<Navigate to="/login" replace />} />
                  </Routes>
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

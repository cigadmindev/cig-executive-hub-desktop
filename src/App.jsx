import React, { Suspense, lazy } from 'react';

// Each page loads only when it's opened (Nov 2026 launch check): the Hub
// used to download every page in one 1.7 MB file before showing anything.
// After a deploy, a tab left open still points at the old page files, which
// are gone; if one fails to load, the page reloads once to pick up the new
// version instead of showing an error.
// Every page's file, fetched quietly in the background once the Hub has
// settled (Nov 2026), so clicking a page swaps it in at once instead of
// showing an empty moment while it downloads.
const pageLoaders = [];
if (typeof window !== 'undefined') {
  const warm = () => {
    let i = 0;
    const next = () => {
      if (i >= pageLoaders.length) return;
      pageLoaders[i++]().catch(() => {});
      (window.requestIdleCallback || ((f) => setTimeout(f, 120)))(next);
    };
    next();
  };
  window.addEventListener('load', () => setTimeout(warm, 1500), { once: true });
}

function lazyPage(load) {
  pageLoaders.push(load);
  return lazy(() =>
    load().then((page) => {
      try { sessionStorage.removeItem('hubChunkReload'); } catch (e) {}
      return page;
    }).catch((err) => {
      let tried = false;
      try { tried = sessionStorage.getItem('hubChunkReload') === '1'; } catch (e) {}
      if (!tried) {
        try { sessionStorage.setItem('hubChunkReload', '1'); } catch (e) {}
        window.location.reload();
        return new Promise(() => {});
      }
      throw err;
    })
  );
}
import { assignedWorkOnly } from './data/accessMatrix';
import { HashRouter, BrowserRouter, Routes, Route, Navigate , useParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { hasFeature } from './data/mockData';
import { ChatProvider } from './context/ChatContext';
import { ScheduleProvider } from './context/ScheduleContext';
import { CustomLocationsProvider } from './context/CustomLocationsContext';
import { AvailabilityProvider } from './context/AvailabilityContext';
import { EventRequestsProvider } from './context/EventRequestsContext';
import { RenewalsProvider } from './context/RenewalsContext';
import { AccessRequestsProvider } from './context/AccessRequestsContext';
import { AnnouncementsProvider } from './context/AnnouncementsContext';
import { BrandAnnouncementsProvider } from './context/BrandAnnouncementsContext';
import { ViewTrackingProvider } from './context/ViewTrackingContext';
import { SupportRequestsProvider } from './context/SupportRequestsContext';
import { SupportAnnouncementsProvider } from './context/SupportAnnouncementsContext';
import { CategoryDriveLinksProvider } from './context/CategoryDriveLinksContext';
import { ExpensesProvider } from './context/ExpensesContext';
import { IntegrationRequestsProvider } from './context/IntegrationRequestsContext';
import { OpeningInfoProvider } from './context/OpeningInfoContext';
import { OpeningOngoingContactsProvider } from './context/OpeningOngoingContactsContext';
import { ExecutiveNotesProvider } from './context/ExecutiveNotesContext';
import { WorkOrdersProvider } from './context/WorkOrdersContext';
import { ThemeProvider } from './context/ThemeContext';
import LoginScreen from './screens/LoginScreen';
import WelcomeScreen from './screens/WelcomeScreen';
const DirectoryScreen = lazyPage(() => import('./screens/DirectoryScreen'));
const ProfileScreen = lazyPage(() => import('./screens/ProfileScreen'));
import AppLayout from './layout/AppLayout';
import HomeScreen from './screens/HomeScreen';
const BrandScreen = lazyPage(() => import('./screens/BrandScreen'));
const LocationScreen = lazyPage(() => import('./screens/LocationScreen'));
const CategoryDetailScreen = lazyPage(() => import('./screens/CategoryDetailScreen'));
const AnnouncementsScreen = lazyPage(() => import('./screens/AnnouncementsScreen'));
const HomeAnnouncementsScreen = lazyPage(() => import('./screens/HomeAnnouncementsScreen'));
const MessagesScreen = lazyPage(() => import('./screens/MessagesScreen'));
const MySpaceScreen = lazyPage(() => import('./screens/MySpaceScreen'));
const CalendarScreen = lazyPage(() => import('./screens/CalendarScreen'));
const AvailabilityScreen = lazyPage(() => import('./screens/AvailabilityScreen'));
const EventRequestsScreen = lazyPage(() => import('./screens/EventRequestsScreen'));
const EmailPreviewScreen = lazyPage(() => import('./screens/EmailPreviewScreen'));
const DailyChecklistsScreen = lazyPage(() => import('./screens/DailyChecklistsScreen'));
const DailyChecklistScreen = lazyPage(() => import('./screens/DailyChecklistScreen'));
import { AccessMatrixProvider } from './context/AccessMatrixContext';
import { atLeast } from './data/accessMatrix';
const RenewalsScreen = lazyPage(() => import('./screens/RenewalsScreen'));
const AdminUsersScreen = lazyPage(() => import('./screens/AdminUsersScreen'));
const AccessRequestsScreen = lazyPage(() => import('./screens/AccessRequestsScreen'));
const SupportScreen = lazyPage(() => import('./screens/SupportScreen'));
const IntegrationRequestsScreen = lazyPage(() => import('./screens/IntegrationRequestsScreen'));
const OpeningSoonScreen = lazyPage(() => import('./screens/OpeningSoonScreen'));
const WaresInventoryScreen = lazyPage(() => import('./screens/WaresInventoryScreen'));
import { UnderRepairGate } from './components/UnderRepair';
import { AccessPresetsProvider } from './context/AccessPresetsContext';
import { OffboardingProvider } from './context/OffboardingContext';
import { NotificationsProvider } from './context/NotificationsContext';
import { DeviceRequestsProvider } from './context/DeviceRequestsContext';
import { CateringProvider } from './context/CateringContext';
import { HubConfigProvider } from './context/HubConfigContext';
const CateringScreen = lazyPage(() => import('./screens/CateringScreen'));
const DeviceRequestsScreen = lazyPage(() => import('./screens/DeviceRequestsScreen'));
const EmergencyScreen = lazyPage(() => import('./screens/EmergencyScreen'));
const HRScreen = lazyPage(() => import('./screens/HRScreen'));
const PreOpeningDocsScreen = lazyPage(() => import('./screens/PreOpeningDocsScreen'));
const OffboardingScreen = lazyPage(() => import('./screens/OffboardingScreen'));
const OpeningChecklistScreen = lazyPage(() => import('./screens/OpeningChecklistScreen'));
const OpeningReplanScreen = lazyPage(() => import('./screens/OpeningReplanScreen'));
const OperationalPOCScreen = lazyPage(() => import('./screens/OperationalPOCScreen'));
const IntegrationsScreen = lazyPage(() => import('./screens/IntegrationsScreen'));
const ExecutiveNotesScreen = lazyPage(() => import('./screens/ExecutiveNotesScreen'));
const WorkOrdersScreen = lazyPage(() => import('./screens/WorkOrdersScreen'));
const ExpensesScreen = lazyPage(() => import('./screens/ExpensesScreen'));
const TrainingScreen = lazyPage(() => import('./screens/training/TrainingScreen'));
const TrainingEditor = lazyPage(() => import('./screens/editor/TrainingEditor'));
// Training, company-wide (21 Dec 2026): the handbook, then each restaurant.
const TrainingHome = lazyPage(() => import('./screens/training/TrainingHome'));
const TraineeScreen = lazyPage(() => import('./screens/training/TraineeScreen'));
const HubEditorScreen = lazyPage(() => import('./screens/editor/HubEditorScreen'));
const RestaurantsEditor = lazyPage(() => import('./screens/editor/RestaurantsEditor'));
const EditorHistoryScreen = lazyPage(() => import('./screens/editor/HistoryScreen'));
const DailyEditor = lazyPage(() => import('./screens/editor/DailyEditor'));
const OpeningEditor = lazyPage(() => import('./screens/editor/OpeningEditor'));
const IntegrationsEditor = lazyPage(() => import('./screens/editor/SimpleEditors').then((m) => ({ default: m.IntegrationsEditor })));
const TilesEditor = lazyPage(() => import('./screens/editor/SimpleEditors').then((m) => ({ default: m.TilesEditor })));
const FoldersEditor = lazyPage(() => import('./screens/editor/SimpleEditors').then((m) => ({ default: m.FoldersEditor })));
const RenewalsEditor = lazyPage(() => import('./screens/editor/SimpleEditors').then((m) => ({ default: m.RenewalsEditor })));
const PartC = (name) => lazyPage(() => import('./screens/editor/PartCEditors').then((m) => ({ default: m[name] })));
const EmergencyEditor = PartC('EmergencyEditor');
const AvailabilityEditor = PartC('AvailabilityEditor');
const CalendarEditor = PartC('CalendarEditor');
const JobsEditor = PartC('JobsEditor');
const GuideEditor = PartC('GuideEditor');
const PocEditor = lazyPage(() => import('./screens/editor/SimpleEditors').then((m) => ({ default: m.PocEditor })));

function TraineeApp() {
  const { logout, user } = useAuth();
  return (
    <HubConfigProvider>
      <div style={{ minHeight: '100vh', background: 'var(--bg-wash)', paddingTop: 'env(safe-area-inset-top)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px max(18px, 4vw)', maxWidth: 1180 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700 }}>
            <span style={{ width: 34, height: 34, borderRadius: 10, background: 'var(--ink)', color: 'var(--ink-text)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800 }}>CIG</span>
            {user?.name}
          </span>
          <button onClick={logout} style={{ padding: '8px 14px', borderRadius: 999, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.6)', color: 'var(--text-primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>Sign out</button>
        </div>
        <Suspense fallback={null}><TrainingScreen standalone /></Suspense>
      </div>
    </HubConfigProvider>
  );
}

function Gate() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ color: 'var(--text-secondary)' }}>Loading…</span>
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/welcome" element={<WelcomeScreen />} />
        <Route path="*" element={<LoginScreen />} />
      </Routes>
    );
  }

  // A trainee (Dec 2026) sees Training and nothing else: no menus, none of
  // the Hub's data loaded.
  if (user.job === 'Trainee') return <TraineeApp />;

  return (
    <Providers>
    <AppLayout>
      <UnderRepairGate>
      <Suspense fallback={<div style={{ minHeight: '60vh' }} />}>
      <Routes>
        <Route path="/" element={<HomeScreen />} />
        <Route path="/brand/:brandId" element={<RequireBrand><BrandScreen /></RequireBrand>} />
        <Route path="/brand/:brandId/location/:locationId" element={<RequireBrand><LocationScreen /></RequireBrand>} />
        <Route path="/brand/:brandId/location/:locationId/daily-checklists" element={<RequireBrand><DailyChecklistsScreen /></RequireBrand>} />
        <Route path="/brand/:brandId/location/:locationId/daily-checklists/:listId" element={<RequireBrand><DailyChecklistScreen /></RequireBrand>} />
        <Route path="/brand/:brandId/location/:locationId/event-requests" element={<RequireBrand><RequireFeature feature="eventRequests"><EventRequestsScreen /></RequireFeature></RequireBrand>} />
        <Route path="/brand/:brandId/location/:locationId/renewals" element={<RequireBrand><RequireFeature feature="renewals"><RenewalsScreen /></RequireFeature></RequireBrand>} />
        <Route path="/brand/:brandId/location/:locationId/category/:categoryId" element={<RequireCategory><CategoryDetailScreen /></RequireCategory>} />
        <Route
          path="/brand/:brandId/location/:locationId/category/:categoryId/announcements"
          element={<RequireCategory><RequireColumn column="announcements" level="post"><AnnouncementsScreen /></RequireColumn></RequireCategory>}
        />
        <Route path="/announcements/new" element={<RequireColumn column="announcements" level="post"><HomeAnnouncementsScreen /></RequireColumn>} />
        <Route path="/messages" element={<MessagesScreen />} />
        <Route path="/calendar" element={<CalendarScreen />} />
        <Route path="/directory" element={<DirectoryScreen />} />
        <Route path="/profile" element={<ProfileScreen />} />
        <Route path="/my-space" element={<MySpaceScreen />} />
        <Route path="/availability" element={<RequireFeature feature="availability"><AvailabilityScreen /></RequireFeature>} />
        <Route path="/admin/users" element={<AdminUsersScreen />} />
        <Route path="/admin/offboarding" element={<RequireReviewer><OffboardingScreen /></RequireReviewer>} />
        <Route path="/access-requests" element={<AccessRequestsScreen />} />
        {/* Emails sent before 8 October link here. */}
        <Route path="/admin/pending-requests" element={<Navigate to="/access-requests" replace />} />
        <Route path="/admin/email-preview" element={<EmailPreviewScreen />} />
        <Route path="/training" element={<TrainingHome />} />
        <Route path="/training/taste" element={<TrainingScreen />} />
        <Route path="/training/trainees/:id" element={<TraineeScreen />} />
        <Route path="/admin/editor/training" element={<TrainingEditor />} />
        <Route path="/admin/editor" element={<HubEditorScreen />} />
        <Route path="/admin/editor/restaurants" element={<RestaurantsEditor />} />
        <Route path="/admin/editor/history" element={<EditorHistoryScreen />} />
        <Route path="/admin/editor/daily-checklists" element={<DailyEditor />} />
        <Route path="/admin/editor/opening-checklist" element={<OpeningEditor />} />
        <Route path="/admin/editor/integrations" element={<IntegrationsEditor />} />
        <Route path="/admin/editor/tiles" element={<TilesEditor />} />
        <Route path="/admin/editor/folders" element={<FoldersEditor />} />
        <Route path="/admin/editor/renewals" element={<RenewalsEditor />} />
        <Route path="/admin/editor/operational-poc" element={<PocEditor />} />
        <Route path="/admin/editor/emergency" element={<EmergencyEditor />} />
        <Route path="/admin/editor/availability" element={<AvailabilityEditor />} />
        <Route path="/admin/editor/calendar" element={<CalendarEditor />} />
        <Route path="/admin/editor/jobs" element={<JobsEditor />} />
        <Route path="/admin/editor/guide" element={<GuideEditor />} />
        <Route path="/opening-replan" element={<RequireFeature feature="openingChecklist"><OpeningReplanScreen /></RequireFeature>} />
        <Route path="/brand/:brandId/location/:locationId/opening-checklist" element={<RequireBrand><RequireFeature feature="openingChecklist"><OpeningChecklistScreen /></RequireFeature></RequireBrand>} />
        <Route path="/brand/:brandId/location/:locationId/operational-poc" element={<RequireBrand><RequireFeature feature="operationalPoc"><OperationalPOCScreen /></RequireFeature></RequireBrand>} />
        <Route path="/brand/:brandId/location/:locationId/integrations" element={<RequireBrand><RequireFeature feature="integrations"><IntegrationsScreen /></RequireFeature></RequireBrand>} />
        <Route path="/support" element={<RequireFeature feature="support"><SupportScreen /></RequireFeature>} />
        <Route path="/integration-requests" element={<RequireColumn column="systemsHelp" level="read"><IntegrationRequestsScreen /></RequireColumn>} />
        <Route path="/opening-soon" element={<OpeningSoonScreen />} />
        <Route path="/wares-inventory" element={<WaresInventoryScreen />} />
        <Route path="/executive-notes" element={<RequireColumn column="executiveNotes" level="read"><ExecutiveNotesScreen /></RequireColumn>} />
        <Route path="/work-orders" element={<RequireFeature feature="workOrders"><WorkOrdersScreen /></RequireFeature>} />
        <Route path="/expenses" element={<RequireFeature feature="expenses"><ExpensesScreen /></RequireFeature>} />
        <Route path="/device-requests" element={<RequireColumn column="deviceRequests" level="read"><DeviceRequestsScreen /></RequireColumn>} />
        <Route path="/catering" element={<RequireColumn column="catering" level="read"><CateringScreen /></RequireColumn>} />
        <Route path="/emergency" element={<RequireColumn column="hr" level="read"><EmergencyScreen /></RequireColumn>} />
        <Route path="/hr" element={<RequireColumn column="hr" level="read"><HRScreen /></RequireColumn>} />
        <Route path="/pre-opening-documents" element={<RequireExecutive><PreOpeningDocsScreen /></RequireExecutive>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </UnderRepairGate>
    </AppLayout>
    </Providers>
  );
}

// Every one of these opens a Firestore listener the moment it mounts.
// They used to sit above the auth gate, so on a cold start they all fired
// while signed out and each threw permission-denied — correct behaviour
// from the rules, but it buried real errors in console noise. Mounting
// them only once there's a user means the listeners start with a token.
function Providers({ children }) {
  return (

      <HubConfigProvider>
      <ThemeProvider>
      <WorkOrdersProvider>
      <ExecutiveNotesProvider>
      {/* Reads role and job to decide whether this account sees everyone's
          receipts or only its own, so it sits inside AuthProvider. */}
      <IntegrationRequestsProvider>
      <CateringProvider>
      <DeviceRequestsProvider>
      <NotificationsProvider>
      <OffboardingProvider>
      <AccessPresetsProvider>
      <AccessMatrixProvider>
      <ExpensesProvider>
      <CategoryDriveLinksProvider>
      <SupportRequestsProvider>
        <SupportAnnouncementsProvider>
          <AnnouncementsProvider>
            <BrandAnnouncementsProvider>
              <ChatProvider>
                <ScheduleProvider>
                  <OpeningInfoProvider>
                    <CustomLocationsProvider>
                      <OpeningOngoingContactsProvider>
                        <AvailabilityProvider>
                          <EventRequestsProvider>
                            <RenewalsProvider>
                              <AccessRequestsProvider>
                                <ViewTrackingProvider>
    {children}

                                </ViewTrackingProvider>
                              </AccessRequestsProvider>
                            </RenewalsProvider>
                          </EventRequestsProvider>
                        </AvailabilityProvider>
                      </OpeningOngoingContactsProvider>
                    </CustomLocationsProvider>
                  </OpeningInfoProvider>
                </ScheduleProvider>
              </ChatProvider>
            </BrandAnnouncementsProvider>
          </AnnouncementsProvider>
        </SupportAnnouncementsProvider>
      </SupportRequestsProvider>
      </CategoryDriveLinksProvider>
      </ExpensesProvider>
      </AccessMatrixProvider>
      </AccessPresetsProvider>
      </OffboardingProvider>
      </NotificationsProvider>
      </DeviceRequestsProvider>
      </CateringProvider>
      </IntegrationRequestsProvider>
      </ExecutiveNotesProvider>
      </WorkOrdersProvider>
      </ThemeProvider>
      </HubConfigProvider>
  );
}



// Executives and admins only - posting announcements. The Directory tile was
// hidden from everyone else, but the address itself was not.
function RequireReviewer({ children }) {
  const { user } = useAuth();
  if (user?.role !== 'admin' && user?.role !== 'executive') return <Navigate to="/" replace />;
  return children;
}

// A restaurant's own page checks the brand. Anything under a location checks
// that location as well, so a Ridgeland-only manager cannot reach Starkville
// by typing the address.
function RequireBrand({ children }) {
  const { user, hasBrandAccess, hasLocationAccess } = useAuth();
  const { brandId, locationId } = useParams();
  if (!hasBrandAccess(user, brandId)) return <Navigate to="/" replace />;
  if (locationId && !hasLocationAccess(user, brandId, locationId)) return <Navigate to={'/brand/' + brandId} replace />;
  return children;
}

function RequireCategory({ children }) {
  const { user, hasBrandAccess, hasLocationAccess, hasCategoryAccess } = useAuth();
  const { brandId, locationId, categoryId } = useParams();
  if (!hasBrandAccess(user, brandId)) return <Navigate to="/" replace />;
  if (!hasLocationAccess(user, brandId, locationId)) return <Navigate to={'/brand/' + brandId} replace />;
  if (!hasCategoryAccess(user, categoryId)) return <Navigate to="/" replace />;
  return children;
}

// A page that follows a column of the who-sees-what table.
// Executives and admins only (Pre-Opening Documents, 16 Oct 2026).
function RequireExecutive({ children }) {
  const { user } = useAuth();
  if (!(user?.role === 'admin' || user?.role === 'executive')) return <Navigate to="/" replace />;
  return children;
}

function RequireColumn({ column, level, children }) {
  const { user } = useAuth();
  if (!atLeast(user, column, level)) return <Navigate to="/" replace />;
  return children;
}

function RequireFeature({ feature, children }) {
  const { user } = useAuth();
  if (!hasFeature(user, feature) && !assignedWorkOnly(user, feature)) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  const Router = window.location.protocol === 'file:' ? HashRouter : BrowserRouter;
  return (
    <AuthProvider>
      {/* Packaged Electron loads from file://, where BrowserRouter can't
          resolve paths — hence HashRouter there. Everywhere else (the web
          build, and Electron in dev against the Vite server) has a real
          origin and a history fallback, so BrowserRouter gives clean,
          shareable URLs instead of /#/messages. */}
      <Router future={{ v7_startTransition: true }}>
        <Gate />
      </Router>
    </AuthProvider>
  );
}

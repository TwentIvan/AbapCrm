import { useEffect } from "react";
import { Switch, Route, useLocation } from "wouter";
import { setBotcaveRouteContext } from "@/lib/botcave";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { AuthProvider } from "@/hooks/use-auth";
import { I18nProvider } from "@/lib/i18n";
import { OrganizationProvider } from "@/contexts/organization-context";
import { ProtectedRoute } from "./lib/protected-route";

import AuthPage from "@/pages/auth-page";
import ResetPasswordPage from "@/pages/reset-password-page";
import DashboardPage from "@/pages/dashboard-page";
import OrganizationsPage from "@/pages/organizations-page";
import ProjectsPage from "@/pages/projects-page";
import TasksPage from "@/pages/tasks-page";
import PartnersPage from "@/pages/partners-page";
import ContactsPage from "@/pages/contacts-page";
import DealsPage from "@/pages/deals-page";
import CalendarPage from "@/pages/calendar-page";
import GlobalCalendarPage from "@/pages/global-calendar-page";
import TimesheetPage from "@/pages/timesheet-page";
import TimesheetsPage from "@/pages/timesheets-page";
import MessagesPage from "@/pages/messages-page";
import ProposalsPage from "@/pages/proposals-page";
import ObligationsPage from "@/pages/obligations-page";
import RateAgreementsPage from "@/pages/rate-agreements-page";
import QuotesPage from "@/pages/quotes-page";
import HumanResourcesPage from "@/pages/human-resources-page";
import SalesOrdersPage from "@/pages/sales-orders-page";
import ProjectAssignmentsPage from "@/pages/project-assignments-page";
import ProjectMilestonesPage from "@/pages/project-milestones-page";
import ProjectHierarchyPage from "@/pages/project-hierarchy-page";
import PurchaseOrdersPage from "@/pages/purchase-orders-page";
import VendorInvoicesPage from "@/pages/vendor-invoices-page";
import CustomerInvoicesPage from "@/pages/customer-invoices-page";
import SapSystemsPage from "@/pages/sap-systems-page";
import SapTransportPage from "@/pages/sap-transport-page";
import { SystemCredentialsPage } from "@/pages/system-credentials-page";
import VPNConnectionsPage from "@/pages/vpn-connections-page";
import WebLinksPage from "@/pages/web-links-page";
import EmailAccountsPage from "@/pages/email-accounts-page";
import AccountPage from "@/pages/account-page";
import BusinessScenariosPage from "@/pages/business-scenarios-page";
import ResourcePlannerPage from "@/pages/resource-planner-page";
import SkillCatalogPage from "@/pages/skill-catalog-page";
import AiAnalyticsPage from "@/pages/ai-analytics-page";
import McpLibraryPage from "@/pages/mcp-library-page";
import AiModelsPage from "@/pages/ai-models-page";
import WorkflowsPage from "@/pages/workflows-page";
import ConnectionWorkflowsPage from "@/pages/connection-workflows-page";
import NotFound from "@/pages/not-found";

// Contesto della pagina per il pannello Botcave a ogni cambio di route.
function BotcaveRouteContext() {
  const [location] = useLocation();
  useEffect(() => {
    setBotcaveRouteContext(location);
  }, [location]);
  return null;
}

function Router() {
  return (
    <Switch>
      <ProtectedRoute path="/" component={DashboardPage} />
      <ProtectedRoute path="/dashboard" component={DashboardPage} />
      <ProtectedRoute path="/organizations" component={OrganizationsPage} />
      <ProtectedRoute path="/projects" component={ProjectsPage} />
      <ProtectedRoute path="/projects/new" component={ProjectsPage} />
      <ProtectedRoute path="/projects/:id/edit" component={ProjectsPage} />
      <ProtectedRoute path="/tasks" component={TasksPage} />
      <ProtectedRoute path="/tasks/new" component={TasksPage} />
      <ProtectedRoute path="/tasks/:id/edit" component={TasksPage} />
      <ProtectedRoute path="/partners" component={PartnersPage} />
      <ProtectedRoute path="/partners/new" component={PartnersPage} />
      <ProtectedRoute path="/partners/:id/edit" component={PartnersPage} />
      <ProtectedRoute path="/contacts" component={ContactsPage} />
      <ProtectedRoute path="/deals" component={DealsPage} />
      <ProtectedRoute path="/calendar" component={CalendarPage} />
      <ProtectedRoute path="/planning-calendar" component={GlobalCalendarPage} />
      <ProtectedRoute path="/timesheet" component={TimesheetPage} />
      <ProtectedRoute path="/timesheets" component={TimesheetsPage} />
      <ProtectedRoute path="/messages" component={MessagesPage} />
      <ProtectedRoute path="/proposals" component={ProposalsPage} />
      <ProtectedRoute path="/obligations" component={ObligationsPage} />
      <ProtectedRoute path="/rate-agreements" component={RateAgreementsPage} />
      <ProtectedRoute path="/quotes" component={QuotesPage} />
      <ProtectedRoute path="/human-resources" component={HumanResourcesPage} />
      <ProtectedRoute path="/sales-orders" component={SalesOrdersPage} />
      <ProtectedRoute path="/project-assignments" component={ProjectAssignmentsPage} />
      <ProtectedRoute path="/project-milestones" component={ProjectMilestonesPage} />
      <ProtectedRoute path="/project-hierarchy" component={ProjectHierarchyPage} />
      <ProtectedRoute path="/purchase-orders" component={PurchaseOrdersPage} />
      <ProtectedRoute path="/vendor-invoices" component={VendorInvoicesPage} />
      <ProtectedRoute path="/invoices" component={CustomerInvoicesPage} />
      <ProtectedRoute path="/sap-systems" component={SapSystemsPage} />
      <ProtectedRoute path="/sap-systems/new" component={SapSystemsPage} />
      <ProtectedRoute path="/sap-systems/:id/edit" component={SapSystemsPage} />
      <ProtectedRoute path="/sap-transport" component={SapTransportPage} />
      <ProtectedRoute path="/vpn-connections" component={VPNConnectionsPage} />
      <ProtectedRoute path="/vpn-connections/new" component={VPNConnectionsPage} />
      <ProtectedRoute path="/vpn-connections/:id/edit" component={VPNConnectionsPage} />
      <ProtectedRoute path="/system-credentials" component={SystemCredentialsPage} />
      <ProtectedRoute path="/system-credentials/new" component={SystemCredentialsPage} />
      <ProtectedRoute path="/system-credentials/:id/edit" component={SystemCredentialsPage} />
      <ProtectedRoute path="/web-links" component={WebLinksPage} />
      <ProtectedRoute path="/email-accounts" component={EmailAccountsPage} />
      <ProtectedRoute path="/email-accounts/new" component={EmailAccountsPage} />
      <ProtectedRoute path="/email-accounts/:id/edit" component={EmailAccountsPage} />
      <ProtectedRoute path="/account" component={AccountPage} />
      <ProtectedRoute path="/account/settings" component={AccountPage} />
      <ProtectedRoute path="/business-scenarios" component={BusinessScenariosPage} />
      <ProtectedRoute path="/resource-planner" component={ResourcePlannerPage} />
      <ProtectedRoute path="/skill-catalog" component={SkillCatalogPage} />
      <ProtectedRoute path="/ai-analytics" component={AiAnalyticsPage} />
      <ProtectedRoute path="/mcp-library" component={McpLibraryPage} />
      <ProtectedRoute path="/ai-models" component={AiModelsPage} />
      <ProtectedRoute path="/workflows" component={WorkflowsPage} />
      <ProtectedRoute path="/connection-workflows" component={ConnectionWorkflowsPage} />
      <ProtectedRoute path="/connection-workflows/new" component={ConnectionWorkflowsPage} />
      <ProtectedRoute path="/connection-workflows/:id/edit" component={ConnectionWorkflowsPage} />
      <Route path="/auth" component={AuthPage} />
      <Route path="/login" component={AuthPage} />
      <Route path="/reset-password" component={ResetPasswordPage} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <OrganizationProvider>
            <I18nProvider>
              <TooltipProvider>
                <Toaster />
                <BotcaveRouteContext />
                <Router />
              </TooltipProvider>
            </I18nProvider>
          </OrganizationProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;

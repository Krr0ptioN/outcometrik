export {
  SignIn,
  SessionMenu,
  useSession,
  type SignInProps,
} from './features/session/components';
export {
  defaultDashboard,
  errorMessage,
  getSession,
  signIn,
  signOut,
} from './features/session/api';
export type { Session, Scope, User } from './features/session/api';
export {
  DEMO_PERSONAS,
  isDemoPersonasEnabled,
  getDemoPersonaPassword,
  validateSignInFields,
  type DemoPersona,
  type DemoPersonaEnv,
  type SignInValidationErrors,
} from './features/session/personas';
export {
  hasWorkspaceAccess,
  getUnauthorizedRedirect,
  resolvePostLoginRedirect,
  isSafeInternalPath,
  formatShellUser,
  type WorkspaceRole,
} from './features/session/role-access';
export {
  RoleWorkspaceShell,
  type RoleWorkspaceShellProps,
} from './features/session/role-shell';
export { buildAdminRoleNav } from './features/session/admin-navigation';
export {
  AdminOverview,
  AdminPeopleAccess,
  AdminOfferings,
  AdminAuditLog,
  type AdminOverviewProps,
} from './features/administration/components';
export { InstitutionWorkspaceSwitcher } from './features/administration/institution-switcher';
export { SavedNotice } from './features/administration/workspace';
export type { OfferingRef } from './features/administration/quick-actions';
export { CoordinatorDashboard } from './features/coordinator/components';
export { UsersAccessAdmin } from './features/administration/users-page';
export { RoleField, type RoleFieldProps } from './features/forms';
export {
  InstitutionsStoreProvider,
  useInstitutionsStore,
  useSelectedInstitution,
  type InstitutionsStoreState,
} from './features/institutions';
export {
  StatsStoreProvider,
  useStatsStore,
  useInstitutionDashboard,
  type StatsStoreState,
} from './features/stats';

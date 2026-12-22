import { createContext, useContext } from 'react';
import { can } from './format.js';

/** The signed-in team member (with effective permissions from /auth/me). */
export const AdminContext = createContext(null);
export const useAdmin = () => useContext(AdminContext);
/** True when the signed-in member has any of these permissions (the owner has all). */
export const useCan = (...perms) => can(useContext(AdminContext), ...perms);

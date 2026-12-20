export type Role = 'employee' | 'manager' | 'finance' | 'admin';

export interface Me {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  employeeCode?: string | null;
  /** Last 4 digits of the person's company cards. */
  cardLast4s?: string[];
  department: { id: string; name: string } | null;
  manager: { id: string; name: string } | null;
  org: { id: string; name: string; slug: string; isDemo: boolean };
}

export interface SessionResponse {
  accessToken: string;
  expiresIn: number;
  user: Me;
}

export interface UserRow {
  _id: string;
  name: string;
  email: string;
  roles: Role[];
  departmentId: string;
  managerId?: string | null;
  employeeCode?: string | null;
  cardLast4s?: string[];
  status: 'invited' | 'active' | 'disabled';
  lastLoginAt?: string | null;
}

export interface Department {
  id: string;
  name: string;
  code: string;
  costCentre: string | null;
  headUserId: string | null;
  userCount?: number;
}

export interface InviteResponse {
  user: UserRow;
  inviteUrl: string;
  expiresAt: string;
}

export const ROLE_LABELS: Record<Role, string> = {
  employee: 'Employee',
  manager: 'Manager',
  finance: 'Finance',
  admin: 'Admin',
};

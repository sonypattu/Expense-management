import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Department, InviteResponse, Role, UserRow } from './models';

export interface InviteInput {
  email: string;
  name: string;
  roles: Role[];
  departmentId: string;
  managerId?: string | null;
  employeeCode?: string;
}

export type UserUpdate = Partial<{
  name: string;
  roles: Role[];
  departmentId: string;
  managerId: string | null;
  employeeCode: string | null;
  status: 'active' | 'disabled';
  cardLast4s: string[];
}>;

export type DepartmentInput = { name: string; code: string; costCentre?: string | null; headUserId?: string | null };

/** Users and departments API (M2). */
@Injectable({ providedIn: 'root' })
export class OrgApi {
  private readonly http = inject(HttpClient);

  listUsers(filter: { q?: string; departmentId?: string; status?: string } = {}) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(filter)) if (v) params = params.set(k, v);
    return firstValueFrom(this.http.get<{ items: UserRow[]; total: number }>('/api/v1/users', { params }));
  }
  invite(input: InviteInput) {
    return firstValueFrom(this.http.post<InviteResponse>('/api/v1/users/invite', input));
  }
  reinvite(id: string) {
    return firstValueFrom(this.http.post<InviteResponse>(`/api/v1/users/${id}/reinvite`, {}));
  }
  updateUser(id: string, update: UserUpdate) {
    return firstValueFrom(this.http.patch<UserRow>(`/api/v1/users/${id}`, update));
  }

  listDepartments() {
    return firstValueFrom(this.http.get<{ items: Department[] }>('/api/v1/departments'));
  }
  createDepartment(input: DepartmentInput) {
    return firstValueFrom(this.http.post<Department>('/api/v1/departments', input));
  }
  updateDepartment(id: string, input: Partial<DepartmentInput>) {
    return firstValueFrom(this.http.patch<Department>(`/api/v1/departments/${id}`, input));
  }
  deleteDepartment(id: string) {
    return firstValueFrom(this.http.delete<void>(`/api/v1/departments/${id}`));
  }
}

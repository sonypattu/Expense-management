import { visibleNav } from './shell';

const labels = (roles: Parameters<typeof visibleNav>[0]) => visibleNav(roles).map((i) => i.label);

describe('visibleNav', () => {
  it('shows employees their own work only', () => {
    expect(labels(['employee'])).toEqual(['Dashboard', 'My claims']);
  });

  it('adds approvals, budgets and reports for managers', () => {
    expect(labels(['employee', 'manager'])).toEqual(['Dashboard', 'My claims', 'Approvals', 'Budgets', 'Reports']);
  });

  it('adds reimbursements and settings for finance', () => {
    expect(labels(['employee', 'finance'])).toEqual(['Dashboard', 'My claims', 'Approvals', 'Reimbursements', 'Company cards', 'Budgets', 'Reports', 'Settings']);
  });

  it('gives admins settings even without finance', () => {
    expect(labels(['employee', 'admin'])).toContain('Settings');
    expect(labels(['employee', 'admin'])).not.toContain('Reimbursements');
  });

  it('shows "My card charges" only to people with a company card', () => {
    expect(visibleNav(['employee'], true).map((i) => i.label)).toEqual(['Dashboard', 'My claims', 'My card charges']);
    expect(labels(['employee'])).not.toContain('My card charges');
  });
});

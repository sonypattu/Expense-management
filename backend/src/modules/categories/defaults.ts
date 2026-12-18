import type { PolicyRules } from '../policy/evaluate';

export interface DefaultCategory {
  code: string;
  name: string;
  icon: string;
  glCode: string;
  policy: PolicyRules;
}

const rupees = (r: number) => Math.round(r * 100);

/** Categories and policies every new organisation starts with (finance can change them). */
export const DEFAULT_CATEGORIES: DefaultCategory[] = [
  { code: 'MEALS', name: 'Meals', icon: 'restaurant', glCode: '6101', policy: { maxPerItemPaise: rupees(1500), maxPerDayPaise: rupees(2000), receiptRequiredAbovePaise: rupees(500), maxAgeDays: 60 } },
  { code: 'CAB', name: 'Local cab and auto', icon: 'local_taxi', glCode: '6102', policy: { maxPerItemPaise: rupees(1500), receiptRequiredAbovePaise: rupees(500), maxAgeDays: 60 } },
  { code: 'FLIGHT', name: 'Flights', icon: 'flight', glCode: '6103', policy: { receiptRequiredAbovePaise: 0, requiresProject: true, maxAgeDays: 90 } },
  { code: 'HOTEL', name: 'Hotel stay', icon: 'hotel', glCode: '6104', policy: { maxPerItemPaise: rupees(6000), receiptRequiredAbovePaise: 0, maxAgeDays: 90 } },
  { code: 'MOBILE', name: 'Mobile and internet', icon: 'smartphone', glCode: '6105', policy: { maxPerMonthPaise: rupees(1000), receiptRequiredAbovePaise: 0, maxAgeDays: 60 } },
  { code: 'SUPPLIES', name: 'Office supplies', icon: 'inventory_2', glCode: '6201', policy: { maxPerItemPaise: rupees(3000), receiptRequiredAbovePaise: rupees(500), maxAgeDays: 60 } },
  { code: 'CLIENT', name: 'Client entertainment', icon: 'groups', glCode: '6301', policy: { maxPerItemPaise: rupees(5000), receiptRequiredAbovePaise: 0, requiresProject: true, maxAgeDays: 60 } },
  { code: 'TRAINING', name: 'Training and courses', icon: 'school', glCode: '6401', policy: { maxPerItemPaise: rupees(15000), receiptRequiredAbovePaise: 0, maxAgeDays: 90 } },
  { code: 'FUEL', name: 'Fuel', icon: 'local_gas_station', glCode: '6106', policy: { maxPerMonthPaise: rupees(4000), receiptRequiredAbovePaise: rupees(500), maxAgeDays: 60 } },
  { code: 'ALCOHOL', name: 'Alcohol', icon: 'no_drinks', glCode: '6999', policy: { blocked: true } },
];

import { validateBusiness } from './business-schema.mjs';
import { withBase } from './content';

const files = import.meta.glob('../../data/business/*.json', { eager: true, import: 'default' });
const read = (name: string) => files['../../data/business/' + name + '.json'];
const edition = validateBusiness({
  china: read('china'), globalA: read('global-a'), globalB: read('global-b'), overview: read('overview'),
});

export const business = edition.overview;
export const companies = [...edition.china.companies, ...edition.globalA.companies, ...edition.globalB.companies];
export type Company = typeof companies[number];
export type Customer = Company['customers'][number];
export type Funding = Company['funding'][number];
export const byCompany = (slug: string) => companies.find(c => c.slug === slug)!;
export const businessLink = (path = '') => withBase('/business/' + (path ? path + '/' : ''));
export const companyLink = (slug: string) => businessLink(slug);

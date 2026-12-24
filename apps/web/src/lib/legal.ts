/**
 * Who the privacy notice and terms speak for. A client who runs their own install changes these
 * three values (and nothing else) to put their own name and contact on the page.
 * Do not add anything private here: this page is public.
 */
export const LEGAL = {
  /** Shown as "we". Today: the developer, as an individual (same name as Settings > About). */
  operatorName: 'Jahidul Islam',
  /** Where people send privacy and legal questions (same address as Settings > About). */
  contactEmail: 'jislam.tester@gmail.com',
  /** Change this whenever the text changes. */
  lastUpdated: '2026-12-24',
} as const;

/** Each section: a heading key and the paragraph or list keys under it, all in i18n.ts. */
export const LEGAL_SECTIONS: { title: string; body: string[]; list?: string[] }[] = [
  { title: 'legal.who.title', body: ['legal.who.p1', 'legal.who.p2'] },
  {
    title: 'legal.data.title',
    body: ['legal.data.p1'],
    list: [
      'legal.data.l1',
      'legal.data.l2',
      'legal.data.l3',
      'legal.data.l4',
      'legal.data.l5',
      'legal.data.l6',
    ],
  },
  { title: 'legal.secrets.title', body: ['legal.secrets.p1', 'legal.secrets.p2'] },
  { title: 'legal.keep.title', body: ['legal.keep.p1', 'legal.keep.p2'] },
  {
    title: 'legal.leaves.title',
    body: ['legal.leaves.p1'],
    list: ['legal.leaves.l1', 'legal.leaves.l2', 'legal.leaves.l3', 'legal.leaves.l4'],
  },
  { title: 'legal.cookies.title', body: ['legal.cookies.p1'] },
  { title: 'legal.rights.title', body: ['legal.rights.p1'] },
  { title: 'legal.terms.title', body: ['legal.terms.p1', 'legal.terms.p2', 'legal.terms.p3'] },
  { title: 'legal.use.title', body: ['legal.use.p1', 'legal.use.p2'] },
  { title: 'legal.changes.title', body: ['legal.changes.p1'] },
];

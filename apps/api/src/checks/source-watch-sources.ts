// What the watcher reads: the eCFR sections and other official pages the rule sets cite. Written out by hand,
// because a rule may cite more sections than it links to; the spec fails when a rule cites one that is not
// here or a rule links a page not read here.
const SECTIONS: Record<string, string[]> = {
  '2': [
    '200.307',
    '200.317',
    '200.318',
    '200.319',
    '200.320',
    '200.324',
    '200.331',
    '200.332',
    '200.432',
    '200.439',
    '200.475',
    '2900.1',
    '2900.10',
    '2900.16',
  ],
  '20': ['678.738', '683.200', '683.205', '683.215'],
  '41': [
    '301-10.132',
    '301-10.133',
    '301-10.134',
    '301-10.135',
    '301-10.136',
    '301-10.141',
    '301-10.301',
    '301-10.306',
  ],
  '48': ['31.205-46'],
}

export interface WatchedSource {
  citation: string
  url: string
}

export const ECFR_SOURCES: WatchedSource[] = Object.entries(SECTIONS).flatMap(([title, sections]) =>
  sections.map((section) => ({
    citation: `${title} CFR ${section}`,
    url: `https://www.ecfr.gov/current/title-${title}/section-${section}`,
  }))
)

// Delaware Code sections by chapter page, as title/chapter/subchapter.
const DELAWARE_SECTIONS: Record<string, string[]> = {
  'title21/c021/sc01': ['2118'],
  'title21/c029/sc01': ['2902'],
  'title29/c069/sc01': ['6902', '6904', '6908'],
  'title29/c069/sc03': ['6926'],
  'title29/c069/sc04': ['6960'],
  'title29/c069/sc06': ['6980', '6982', '6986', '6989B'],
  'title29/c100': ['10003'],
}

export const WEB_SOURCES: WatchedSource[] = [
  ...Object.entries(DELAWARE_SECTIONS).flatMap(([chapter, sections]) =>
    sections.map((section) => ({
      citation: `${/^title(\d+)/.exec(chapter)?.[1]} Del. C. ${section}`,
      url: `https://delcode.delaware.gov/${chapter}/index.html#${section}`,
    }))
  ),
  { citation: '49 U.S.C. 40118', url: 'https://uscode.house.gov/us/usc/t49/s40118/' },
  { citation: 'GSA mileage rates', url: 'https://www.gsa.gov/mileage' },
  {
    citation: 'Delaware Executive Order 22',
    url: 'https://governor.delaware.gov/executive-orders/executive-order-22/',
  },
  {
    citation: 'Delaware Executive Order 49',
    url: 'https://archivesfiles.delaware.gov/Executive-Orders/Carney/Carney_EO049.pdf',
  },
]

export const ALL_SOURCES: WatchedSource[] = [...ECFR_SOURCES, ...WEB_SOURCES]

export function isEcfrUrl(url: string | null): boolean {
  if (!url) return false
  try {
    const host = new URL(url).hostname
    return host === 'www.ecfr.gov' || host === 'ecfr.gov'
  } catch {
    return false
  }
}

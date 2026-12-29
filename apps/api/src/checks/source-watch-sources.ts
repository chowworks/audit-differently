// What the watcher reads: the eCFR sections the rule sets cite. Written out by hand, because a rule may cite
// more sections than it links to; the spec fails when a rule cites one that is not here. Sources with no
// clean feed (Delaware Code, executive orders, GSA, the U.S. Code) are not listed.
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

export const ECFR_SOURCES = Object.entries(SECTIONS).flatMap(([title, sections]) =>
  sections.map((section) => ({
    citation: `${title} CFR ${section}`,
    url: `https://www.ecfr.gov/current/title-${title}/section-${section}`,
  }))
)

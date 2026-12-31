/**
 * The rule sets a charge is checked against (#14). We own them: users read them and cannot edit them. A change is a
 * reviewed change to that set’s file under rules/sets/, and a charge is checked against the version in force on its date.
 *
 * Rule set 7 (the award's own terms) is not here: it belongs to one engagement and a person records it from the award
 * document. Where the award's terms and a rule disagree, the award's terms win (#116).
 */

export * from './rules/types'
export * from './rules/catalog'
export * from './rules/award-terms'
export * from './rules/effective'
export * from './rules/spending'

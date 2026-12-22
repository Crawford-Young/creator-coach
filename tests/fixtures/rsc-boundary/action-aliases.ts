// A banner-less module re-naming Server Actions: an alias is the same server
// reference. server-good.tsx imports these.
import { saveDraft, selectItem } from './actions'

export const persist = saveDraft
export const choose = selectItem

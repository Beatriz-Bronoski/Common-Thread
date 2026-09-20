import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
afterEach(() => cleanup())
// jsdom has no layout or media APIs
;(globalThis as any).matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
if (typeof Element !== 'undefined') {
  Element.prototype.scrollTo ??= function () {} as any
  Element.prototype.scrollIntoView ??= function () {}
}

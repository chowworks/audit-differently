import { fingerprint, normalizeSourceText } from './source-watch'
import { webReader } from './source-watch-web'

// Every page here is FIXTURE: made up for tests, never real regulation text.
const DELAWARE = 'https://delcode.delaware.gov/title29/c069/sc01/index.html'
const chapter = (menu: string, first: string) => `
<nav>${menu}</nav>
<div id="CodeBody">
<div class="Section"><div class="SectionHead" id="6901">§ 6901. FIXTURE</div><p>${first}</p></div>
<div class="Section"><div class="SectionHead" id="6902">§ 6902. FIXTURE</div><p>FIXTURE second section.</p></div>
</div><footer class="footer">FIXTURE footer</footer>`

const serve = (body: string | Uint8Array, status = 200) =>
  jest.fn(async () => new Response(body as BodyInit, { status }))

const read = (url: string, body: string | Uint8Array) =>
  webReader(serve(body), { retryDelayMs: 0 })(url)

/** The text as it is fingerprinted: no tags and no spaces. */
const words = async (url: string, body: string) =>
  normalizeSourceText((await read(url, body)).text ?? '')

describe('webReader', () => {
  it('reads one Delaware section, so a change to the menu or a neighbour is not a change', async () => {
    const url = `${DELAWARE}#6902`
    const before = await read(url, chapter('FIXTURE menu', 'FIXTURE first section.'))
    const after = await read(url, chapter('FIXTURE new menu', 'FIXTURE first section, amended.'))
    expect(normalizeSourceText(before.text ?? '')).toBe('§6902.FIXTUREFIXTUREsecondsection.')
    expect(fingerprint(after.text ?? '')).toBe(fingerprint(before.text ?? ''))
  })

  it('downloads a chapter page once for all its sections', async () => {
    const get = serve(chapter('FIXTURE', 'FIXTURE first section.'))
    const reader = webReader(get, { retryDelayMs: 0 })
    await reader(`${DELAWARE}#6901`)
    await reader(`${DELAWARE}#6902`)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('cannot check a page without the expected text, rather than calling it unchanged', async () => {
    const block = '<html><h1>FIXTURE Request Access</h1><p>FIXTURE</p></html>'
    for (const url of [
      `${DELAWARE}#6902`,
      'https://uscode.house.gov/us/usc/t49/s40118/',
      'https://www.gsa.gov/mileage',
      'https://governor.delaware.gov/executive-orders/executive-order-22/',
    ]) {
      expect(await read(url, block)).toEqual({
        text: null,
        reason: 'the page does not have the expected text',
      })
    }
  })

  it('leaves out the U.S. Code currency line and notes', async () => {
    const page = `<p>FIXTURE current through 1</p><h3>49 U.S.C. 40118</h3>
<div class="statutory-body-container"><p>FIXTURE statute.</p></div>
<div class="note-block">FIXTURE note</div>`
    expect(await words('https://uscode.house.gov/us/usc/t49/s40118/', page)).toBe('FIXTUREstatute.')
  })

  it('reads GSA current rates without past years or scripts', async () => {
    const page = `<nav>FIXTURE menu</nav><h1>FIXTURE rates</h1><script>FIXTURE()</script>
<table><tr><td>FIXTURE rate</td></tr></table><h2>Find a past mileage rate</h2><table></table>`
    expect(await words('https://www.gsa.gov/mileage', page)).toBe('FIXTUREratesFIXTURErate')
  })

  it('reads the body of an executive order', async () => {
    const page = `<article><div>FIXTURE date</div><div class="eo-body">FIXTURE order.</div></article>`
    const url = 'https://governor.delaware.gov/executive-orders/executive-order-22/'
    expect(await words(url, page)).toBe('FIXTUREorder.')
  })

  it('fingerprints a PDF by its bytes and refuses a page served in its place', async () => {
    const url = 'https://archivesfiles.delaware.gov/Executive-Orders/FIXTURE.pdf'
    const one = await read(url, '%PDF FIXTURE one')
    const two = await read(url, '%PDF FIXTURE two')
    expect(one.text).toMatch(/^PDF file with SHA-256 [a-f0-9]{64}$/)
    expect(two.text).not.toBe(one.text)
    expect(await read(url, '<html>FIXTURE</html>')).toEqual({ text: null, reason: 'not a PDF' })
  })

  it('reports a failed download and a site it cannot read', async () => {
    const reader = webReader(serve('', 403), { retryDelayMs: 0 })
    expect(await reader('https://www.gsa.gov/mileage')).toEqual({ text: null, reason: 'HTTP 403' })
    expect(await reader('https://example.invalid/page')).toEqual({
      text: null,
      reason: 'no reader for this site',
    })
  })
})
